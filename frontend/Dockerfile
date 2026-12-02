# openfit-web: budowa PWA (node) → statyczne pliki w nginx + proxy API. Kontekst: katalog główny repo.
# BASE_PATH – podścieżka aplikacji (/fit → https://fit.example.com/fit/). TRUSTED_PROXY – adres zaufanego proxy.
ARG BASE_PATH=/fit
ARG TRUSTED_PROXY=172.16.0.0/12

FROM node:24-alpine AS build
ARG BASE_PATH
WORKDIR /b
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN rm -rf node_modules/.vite && BASE_PATH="$BASE_PATH" npm run build

FROM nginx:alpine
ARG BASE_PATH
ARG TRUSTED_PROXY
RUN rm -f /etc/nginx/conf.d/default.conf
COPY frontend/nginx.conf /tmp/openfit.conf
RUN B="/$(echo "$BASE_PATH" | sed 's#^/*##; s#/*$##')" && sed "s#__BASE__#$B#g; s#__TRUSTED_PROXY__#$TRUSTED_PROXY#g" /tmp/openfit.conf > /etc/nginx/conf.d/openfit.conf && rm /tmp/openfit.conf
COPY --from=build /b/dist /usr/share/nginx/html${BASE_PATH}
EXPOSE 8080
