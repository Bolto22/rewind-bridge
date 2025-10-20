FROM mcr.microsoft.com/playwright:focal

WORKDIR /app
COPY package.json ./
RUN npm i
COPY index.js ./
RUN mkdir -p data

ENV TARGET_URL="https://rewind.lol/user.html?username=Bolto%232012&region=EUW"
EXPOSE 3000
CMD ["npm","start"]
