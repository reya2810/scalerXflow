# Stage 1: Build static Go binary (pure-Go SQLite, CGO disabled)
FROM golang:1.22-alpine AS builder

WORKDIR /src

COPY go.mod go.sum* ./
RUN go mod download

COPY . .
RUN go mod tidy && CGO_ENABLED=0 GOOS=linux go build -o /app/server .

# Stage 2: Minimal Alpine runtime image
FROM alpine:3.20

RUN apk add --no-cache ca-certificates wget \
    && mkdir -p /data

WORKDIR /app
COPY --from=builder /app/server /app/server

EXPOSE 8080

CMD ["/app/server"]
