FROM node:lts-alpine

ENV NODE_ENV=production
WORKDIR /app

# --chown: the app runs as the unprivileged "node" user, so the files must be readable by it
# even when they were created with restrictive permissions on the build machine.
COPY --chown=node:node package*.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY --chown=node:node server.js ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node public ./public

USER node
EXPOSE 8080
CMD ["node", "server.js"]
