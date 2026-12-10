ARG NODE_IMAGE
FROM ${NODE_IMAGE}
WORKDIR /opt/calibugan
ENV NODE_ENV=production TZ=UTC
# Deliberate copies keep application data, node_modules, Git and secrets out.
COPY --chown=node:node app/common.mjs app/document-machine-auth.mjs ./app/
COPY --chown=node:node services/document-scanner/src ./services/document-scanner/src
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD ["node", "services/document-scanner/src/healthcheck.mjs"]
CMD ["node", "services/document-scanner/src/main.mjs"]
