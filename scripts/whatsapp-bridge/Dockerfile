FROM node:22-alpine

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY index.mjs ./

ENV PORT=3001
EXPOSE 3001

CMD ["node", "index.mjs"]
