# Testing backup and restore with Byterun

This guide uses Byterun as the application under test. It is written to work with any Kubernetes
backup tool (CSI volume snapshots, Velero, Kasten and so on). Commands for the backup tool itself
are not included: use your tool's own interface for those steps.

> **Warning.** Some steps delete data and namespaces. Run them only on a test cluster you can lose,
> never on a cluster that holds anything you care about. Everything here is provided without
> warranty (see the disclaimer in the main README).

## What is in the application

| Component | Kind | State |
|---|---|---|
| `mongodb` | StatefulSet, 1 pod | PersistentVolumeClaim `data-mongodb-0` (2 GiB), holds the `highscores` collection |
| `byterun` | Deployment, 1 pod | None. Recreated from its manifest |
| `byterun-mongo` | Secret | MongoDB credentials, created by you at install time |
| `mongodb`, `byterun` | Services | None |

So the thing that must come back after a restore is one volume, plus the Kubernetes objects around
it. The Secret must be restored too, otherwise the application cannot authenticate.

## Before you start

1. Install Byterun on Kubernetes as described in the main README, in a namespace called `byterun`.
2. Make the application reachable from where you work:

   ```bash
   kubectl -n byterun port-forward svc/byterun 8080:80
   ```

   Leave it running in another terminal. The examples use `http://localhost:8080`.
3. Check that the leaderboard panel says `storage: mongo`. If it says `memory`, the database is not
   configured and there is nothing to back up.

## Test 1: backup and restore of the volume (crash-consistent)

This is the baseline. The tool takes a snapshot of the volume while MongoDB is running. MongoDB
writes a journal by default, and the journal is on the same volume as the data, so a snapshot taken
at any instant is expected to be recoverable: when the restored pod starts, MongoDB replays the
journal. This is general MongoDB behaviour and you should confirm it with your MongoDB version and
storage driver, which is exactly what this test does.

**1. Create known data and record it.**

```bash
scripts/seed-scores.sh http://localhost:8080 20
scripts/show-scores.sh http://localhost:8080 | tee before.txt
```

You can also play and save a few scores by hand. Note the count and the best score from `/api/stats`.

**2. Back up the `byterun` namespace** with your tool. Include the PersistentVolumeClaim and the
Secret. Wait until the backup is complete and note the name of the restore point.

**3. Destroy the data.** Choose one:

```bash
# A: delete the whole namespace (data volume included)
kubectl delete namespace byterun

# B: only empty the collection, keep everything else
kubectl -n byterun exec mongodb-0 -- mongosh --quiet -u root -p "$(kubectl -n byterun get secret byterun-mongo -o jsonpath='{.data.MONGO_INITDB_ROOT_PASSWORD}' | base64 -d)" \
  --authenticationDatabase admin byterun --eval "db.highscores.drop()"
```

If your tool keeps volume snapshots inside the volume (some storage drivers do), deleting the
namespace also deletes those snapshots, and only an exported copy of the backup can be restored.
Check this on your storage driver before you choose option A.

**4. Restore.** Prefer restoring into a **new namespace** (for example `byterun-restored`), so you
can compare against the original and avoid overwriting anything:

- Select the restore point, choose a different target namespace, and restore all resources.
- Wait for the pods:

  ```bash
  kubectl -n byterun-restored rollout status statefulset/mongodb --timeout=300s
  kubectl -n byterun-restored rollout status deployment/byterun --timeout=180s
  ```

**5. Verify.**

```bash
kubectl -n byterun-restored port-forward svc/byterun 8081:80
scripts/show-scores.sh http://localhost:8081 | tee after.txt
diff before.txt after.txt && echo "IDENTICAL"
```

Success means the count, the best score and the top 10 are identical, and the application page shows
`storage: mongo`. Things worth noticing and writing down:

- How long the restore took, and how long until the application was Ready.
- Whether the Service ports, labels and the Secret came back as they were.
- What the MongoDB log says on first start (`kubectl -n byterun-restored logs mongodb-0`): a journal
  recovery message is normal after a crash-consistent restore.

## Test 2: application-consistent backup

Here you freeze the database writes for the instant of the snapshot, so the volume contains a clean
state and no journal replay is needed. With MongoDB the usual way is to lock and unlock writes
around the snapshot, with hooks of your backup tool (a pre-backup and a post-backup command):

```bash
# before the snapshot
mongosh -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "db.fsyncLock()"
# after the snapshot
mongosh -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --eval "db.fsyncUnlock()"
```

Points to check, because they depend on your MongoDB version and on your tool:

- That the lock is still held between the two commands even though they run in separate sessions.
  Check the MongoDB documentation for `fsyncLock` for your version, and test it.
- That the unlock always runs, also when the backup fails. A lock that stays on blocks every write,
  and the game would stop saving scores. The `/api/scores` POST will hang or fail while it is locked.
- That a restored volume does not carry the lock with it. Write something after the restore to check.

Repeat steps 1 to 5 of Test 1 with these hooks, and compare the results and the timings.

## Test 3: logical backup (optional)

Instead of a volume snapshot, export the data with MongoDB's own tools and import it into an empty
database. It is slower and larger, but independent of the storage driver and portable between
clusters and MongoDB versions. Use `mongodump` and `mongorestore` from a pod or machine that has
the MongoDB database tools installed, pointing at `mongodb:27017`.

## Variations that teach something

- **Restore with the application running vs stopped.** Does the tool scale the workloads down first?
- **Restore into the original namespace** (an in-place restore). Only on a throwaway cluster:
  depending on the tool it can delete the existing volume before the restore completes.
- **Write while the backup runs.** Open the game, keep saving scores during the backup, then see
  which scores are in the restore point. Scores saved after the backup must not be there.
- **Scheduled backups and retention.** Let a schedule run for a day and restore the oldest and the
  newest restore points.
- **Cross-cluster restore.** Restore into a second cluster with a different StorageClass, if your
  tool supports it. You will have to adapt `storageClassName`.

## Cleanup

```bash
kubectl delete namespace byterun
kubectl delete namespace byterun-restored
```

Also delete the test restore points and backups in your backup tool, so they do not pile up.
