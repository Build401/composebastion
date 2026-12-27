# Acceptance-only MinIO fixture, built from RELEASE.2024-12-18T13-15-44Z.
# The upstream Docker Hub image is no longer available.
FROM golang:1.26.12-alpine@sha256:4d2cf55d41880773be5cf6ad35fbdd53d3555d44e476a7892594482eac973bbe AS builder
ENV GOTOOLCHAIN=local
RUN set -eu; \
    version=v0.0.0-20241218131544-16f8cf1c52f0; \
    go mod download -json "github.com/minio/minio@${version}" > /tmp/minio.json; \
    grep -F '"Sum": "h1:VkIkrCKtbftWOcvIN45eXM5Y+BHo6kLrH3bRf2TBrvg="' /tmp/minio.json; \
    cd "$(go env GOMODCACHE)/github.com/minio/minio@${version}"; \
    CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false \
      -ldflags="-s -w -X github.com/minio/minio/cmd.Version=2024-12-18T13:15:44Z -X github.com/minio/minio/cmd.ReleaseTag=RELEASE.2024-12-18T13-15-44Z -X github.com/minio/minio/cmd.CommitID=16f8cf1c52f0a77eeb8f7565aaf7f7df12454583" \
      -o /out/minio .; \
    cp LICENSE /out/LICENSE; \
    /out/minio --version | grep -F 'RELEASE.2024-12-18T13-15-44Z'

FROM alpine:3.24.1@sha256:28bd5fe8b56d1bd048e5babf5b10710ebe0bae67db86916198a6eec434943f8b
COPY --from=builder /out/minio /usr/local/bin/minio
COPY --from=builder /out/LICENSE /licenses/minio/LICENSE
RUN mkdir -p /data /home/minio && chown -R 1000:1000 /data /home/minio
ENV HOME=/home/minio
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/minio"]
