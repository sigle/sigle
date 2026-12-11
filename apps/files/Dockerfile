FROM rust:1-slim-bookworm AS builder

WORKDIR /app

# Build the dependencies first, they change less often than the source
COPY apps/files/Cargo.toml apps/files/Cargo.lock ./
RUN mkdir src && echo "fn main() {}" > src/main.rs && \
    cargo build --release --locked && \
    rm -r src

COPY apps/files/src src
# Newer than the placeholder build, so cargo rebuilds the binary
RUN touch src/main.rs && cargo build --release --locked

# glibc and the CA certificates the bucket's HTTPS needs, nothing else
FROM gcr.io/distroless/cc-debian12:nonroot

COPY --from=builder /app/target/release/sigle-files /sigle-files

ENTRYPOINT ["/sigle-files"]
