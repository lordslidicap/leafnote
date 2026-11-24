# ---- build stage ----
FROM golang:1.22-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
COPY web ./web
RUN CGO_ENABLED=0 go build -ldflags "-s -w" -o /leafnote .

# ---- runtime stage ----
FROM alpine:3.19
RUN adduser -D -u 1000 leafnote
COPY --from=build /leafnote /usr/local/bin/leafnote
USER leafnote
WORKDIR /data
ENV LEAFNOTE_ADDR=:8080
ENV LEAFNOTE_DATA=/data/leafnote-data.json
EXPOSE 8080
VOLUME ["/data"]
ENTRYPOINT ["leafnote"]
