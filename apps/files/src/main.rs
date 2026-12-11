//! Serves the files of the uploads bucket, which is private, at
//! `/<object key>`. The server stores each image under a key that contains a
//! hash of its content, so a key never changes content and responses are
//! cached forever.

use std::env;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use reqwest::Url;
use rusty_s3::{Bucket, Credentials, S3Action, UrlStyle};

const IMMUTABLE: &str = "public, max-age=31536000, immutable";

/// Headers of the bucket's response that are passed on to the client.
const FORWARDED_HEADERS: [header::HeaderName; 4] = [
    header::CONTENT_LENGTH,
    header::CONTENT_TYPE,
    header::ETAG,
    header::LAST_MODIFIED,
];

#[derive(Clone)]
struct AppState {
    bucket: Bucket,
    client: reqwest::Client,
    credentials: Credentials,
}

fn app(bucket: AppState) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .fallback(serve_file)
        .with_state(bucket)
}

/// Keys the server creates, such as `u/<user>/drafts/<draft>/<hash>.webp`.
/// Anything else is not a file, including `.` and `..` segments.
fn is_valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.split('/').all(|segment| {
            !segment.is_empty()
                && segment != "."
                && segment != ".."
                && segment
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
        })
}

fn empty(status: StatusCode) -> Response {
    // Only files are cached: a missing key can be uploaded later.
    (status, [(header::CACHE_CONTROL, "no-store")]).into_response()
}

async fn serve_file(
    State(state): State<AppState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        let mut response = empty(StatusCode::METHOD_NOT_ALLOWED);
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return response;
    }

    let key = uri.path().trim_start_matches('/');
    if !is_valid_key(key) {
        return empty(StatusCode::NOT_FOUND);
    }

    // Signed URLs expire after a minute, which only has to cover the request.
    let expires_in = Duration::from_secs(60);
    let url = if method == Method::HEAD {
        state
            .bucket
            .head_object(Some(&state.credentials), key)
            .sign(expires_in)
    } else {
        state
            .bucket
            .get_object(Some(&state.credentials), key)
            .sign(expires_in)
    };

    let mut request = state.client.request(method.clone(), url);
    if let Some(etag) = headers.get(header::IF_NONE_MATCH) {
        request = request.header(header::IF_NONE_MATCH, etag);
    }

    let upstream = match request.send().await {
        Ok(upstream) => upstream,
        Err(error) => {
            // Without the URL, whose signature grants access for a minute
            eprintln!("bucket request failed for {key}: {}", error.without_url());
            return empty(StatusCode::BAD_GATEWAY);
        }
    };

    let status = upstream.status();
    if status != StatusCode::OK && status != StatusCode::NOT_MODIFIED {
        if status == StatusCode::NOT_FOUND {
            return empty(StatusCode::NOT_FOUND);
        }
        eprintln!("bucket answered {status} for {key}");
        return empty(StatusCode::BAD_GATEWAY);
    }

    let mut response = Response::builder()
        .status(status)
        .header(header::CACHE_CONTROL, IMMUTABLE)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    for name in FORWARDED_HEADERS {
        if let Some(value) = upstream.headers().get(&name) {
            response = response.header(name, value);
        }
    }

    let body = if method == Method::GET && status == StatusCode::OK {
        Body::from_stream(upstream.bytes_stream())
    } else {
        Body::empty()
    };
    response.body(body).unwrap_or_else(|error| {
        eprintln!("invalid response for {key}: {error}");
        empty(StatusCode::BAD_GATEWAY)
    })
}

fn required(name: &str) -> String {
    env::var(name).unwrap_or_else(|_| panic!("{name} is not set"))
}

async fn shutdown() {
    let mut terminate = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        .expect("SIGTERM handler");
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}

#[tokio::main]
async fn main() {
    let endpoint: Url = required("S3_ENDPOINT")
        .parse()
        .expect("S3_ENDPOINT is a URL");
    // Addressed path-style, `<endpoint>/<bucket>/<key>`, like the server.
    let bucket = Bucket::new(endpoint, UrlStyle::Path, required("S3_BUCKET"), "auto")
        .expect("S3_ENDPOINT and S3_BUCKET make a bucket URL");
    let credentials = Credentials::new(
        required("S3_ACCESS_KEY_ID"),
        required("S3_SECRET_ACCESS_KEY"),
    );
    let state = AppState {
        bucket,
        // A stalled bucket fails the request instead of holding it open. The
        // read timeout bounds each wait for data, not the whole download.
        client: reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .read_timeout(Duration::from_secs(15))
            .build()
            .expect("HTTP client"),
        credentials,
    };

    let port = env::var("PORT").unwrap_or_else(|_| "8080".to_owned());
    let listener = tokio::net::TcpListener::bind(format!("[::]:{port}"))
        .await
        .expect("bind the port");
    println!("Listening on port {port}");
    axum::serve(listener, app(state))
        .with_graceful_shutdown(shutdown())
        .await
        .expect("serve");
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::{Path, RawQuery};

    async fn spawn(router: Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        format!("http://{address}")
    }

    /// A bucket named `uploads` that holds `u/a/1.webp` and rejects unsigned
    /// requests.
    async fn fake_bucket(
        Path(key): Path<String>,
        RawQuery(query): RawQuery,
        headers: HeaderMap,
    ) -> Response {
        if !query.unwrap_or_default().contains("X-Amz-Signature=") {
            return StatusCode::FORBIDDEN.into_response();
        }
        if key != "u/a/1.webp" {
            return StatusCode::NOT_FOUND.into_response();
        }
        let etag = [(header::ETAG, "\"v1\"")];
        if headers
            .get(header::IF_NONE_MATCH)
            .is_some_and(|value| value == "\"v1\"")
        {
            return (StatusCode::NOT_MODIFIED, etag).into_response();
        }
        (
            etag,
            [
                (header::CONTENT_TYPE, "image/webp"),
                (header::CACHE_CONTROL, "private"),
            ],
            "image",
        )
            .into_response()
    }

    async fn files() -> String {
        let bucket_url = spawn(Router::new().route("/uploads/{*key}", get(fake_bucket))).await;
        let state = AppState {
            bucket: Bucket::new(
                bucket_url.parse().unwrap(),
                UrlStyle::Path,
                "uploads",
                "auto",
            )
            .unwrap(),
            client: reqwest::Client::new(),
            credentials: Credentials::new("key", "secret"),
        };
        spawn(app(state)).await
    }

    #[tokio::test]
    async fn serves_a_file_with_immutable_caching() {
        let base = files().await;
        let response = reqwest::get(format!("{base}/u/a/1.webp")).await.unwrap();

        assert_eq!(response.status(), StatusCode::OK);
        let headers = response.headers().clone();
        assert_eq!(headers[header::CONTENT_TYPE], "image/webp");
        assert_eq!(headers[header::CONTENT_LENGTH], "5");
        assert_eq!(headers[header::ETAG], "\"v1\"");
        assert_eq!(headers[header::CACHE_CONTROL], IMMUTABLE);
        assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
        assert_eq!(response.text().await.unwrap(), "image");
    }

    #[tokio::test]
    async fn answers_head_and_conditional_requests_without_a_body() {
        let base = files().await;
        let client = reqwest::Client::new();
        let url = format!("{base}/u/a/1.webp");

        let head = client.head(&url).send().await.unwrap();
        assert_eq!(head.status(), StatusCode::OK);
        assert_eq!(head.headers()[header::CONTENT_LENGTH], "5");

        let cached = client
            .get(&url)
            .header(header::IF_NONE_MATCH, "\"v1\"")
            .send()
            .await
            .unwrap();
        assert_eq!(cached.status(), StatusCode::NOT_MODIFIED);
        assert_eq!(cached.headers()[header::ETAG], "\"v1\"");
        assert_eq!(cached.text().await.unwrap(), "");
    }

    #[tokio::test]
    async fn rejects_missing_keys_invalid_paths_and_other_methods() {
        let base = files().await;
        let client = reqwest::Client::new();

        for path in [
            "/u/a/2.webp",
            "/",
            "/u/a%2F1.webp",
            "/u//a/1.webp",
            "/u/%2e%2e/a/1.webp",
        ] {
            let response = client.get(format!("{base}{path}")).send().await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND, "{path}");
            assert_eq!(
                response.headers()[header::CACHE_CONTROL],
                "no-store",
                "{path}"
            );
        }

        let post = client
            .post(format!("{base}/u/a/1.webp"))
            .send()
            .await
            .unwrap();
        assert_eq!(post.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(post.headers()[header::ALLOW], "GET, HEAD");
    }
}
