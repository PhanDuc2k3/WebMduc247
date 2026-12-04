FROM node:22-bookworm-slim

WORKDIR /app
COPY . .
RUN npm ci --omit=dev --no-audit --no-fund

EXPOSE 5100
CMD ["npm", "run", "gateway:start"]
