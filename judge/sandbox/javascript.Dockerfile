FROM node:22-bookworm-slim
WORKDIR /opt/runner
COPY package.json ./
RUN npm install --omit=dev --ignore-scripts && npm cache clean --force
COPY grade.mjs ./
ENV HOME=/work TMPDIR=/work
USER node
WORKDIR /work
ENTRYPOINT ["node", "/opt/runner/grade.mjs"]
