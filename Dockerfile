FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY index.js ./
COPY src ./src
COPY data.example ./data.example
# auth_info (the WhatsApp login) and data (answers, timetable) are mounted from the host
USER node
CMD ["node", "index.js"]
