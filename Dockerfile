# The hosted Review Portal: clones the repository at start, serves the portal with sign-in,
# runs the review tools on behalf of signed-in reviewers, commits and pushes under their names.
FROM node:20-alpine
RUN apk add --no-cache git
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --omit=dev --no-audit --no-fund
COPY . .
ENV PORT=8080 NODE_ENV=production REPO_DIR=/work
EXPOSE 8080
CMD ["node", "server/app.mjs"]
