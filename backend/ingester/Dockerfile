# syntax=docker/dockerfile:1

# ---- build stage: compile the ingester against the whole backend module ----
FROM golang:1.27-alpine@sha256:8a75a689dd0c842764e6df05ff6d8a06fd2c2824f3668352f747bef28e6b39fa AS build
WORKDIR /src

COPY go.mod go.sum ./
RUN go mod download

COPY . .

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/ingester ./ingester

# ---- runtime stage: distroless static (nonroot, CA certs) ----
# The static distroless image ships CA certificates, which the ingester needs
# for ESPN HTTPS, Neon TLS, and the R2 S3 endpoint.
FROM gcr.io/distroless/static-debian12:nonroot@sha256:afa5c872c891853ca7fcf1f12c3edb23f7eeef36189728842dd51042ff57f7ab
WORKDIR /
COPY --from=build /out/ingester /ingester

# Outbound-only worker: no port is exposed.
USER nonroot:nonroot
ENTRYPOINT ["/ingester"]
