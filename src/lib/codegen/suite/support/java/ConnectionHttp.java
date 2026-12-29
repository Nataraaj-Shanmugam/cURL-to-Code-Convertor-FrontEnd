package support;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Authenticator;
import java.net.InetSocketAddress;
import java.net.PasswordAuthentication;
import java.net.ProxySelector;
import java.net.Socket;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.security.SecureRandom;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import javax.net.ssl.KeyManager;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLEngine;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509ExtendedTrustManager;

/** One host and how to talk to it: a single java.net.http.HttpClient, and what every request to it shares. */
public final class Connection {
    /** Headers the JDK client sets itself and refuses to take. */
    private static final Set<String> RESTRICTED = Set.of("connection", "content-length", "expect", "host", "upgrade");

    static {
        // The JDK reads it once, with the first connection of all: a proxy's login goes to https addresses too.
        System.setProperty("jdk.http.auth.tunneling.disabledSchemes", "");
    }

    private final String baseUrl;
    private final HttpClient.Builder builder = HttpClient.newBuilder();
    private final Map<String, Map<String, Object>> shared = new LinkedHashMap<>();
    private Duration timeout;
    //@if redirects
    private int redirects;
    //@end
    private KeyManager[] keys;
    private TrustManager[] trust;
    private HttpClient client;

    public Connection(String baseUrl) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
    }

    /** A connection that uses a client of your own. */
    public static Connection of(HttpClient yours, String baseUrl) {
        Connection connection = new Connection(baseUrl);
        connection.client = yours;
        return connection;
    }

    public Connection header(String name, String value) {
        return share("header", name, value);
    }

    public Connection query(String name, String value) {
        return share("query", name, value);
    }

    public Connection cookie(String name, String value) {
        return share("cookie", name, value);
    }

    private Connection share(String kind, String name, String value) {
        shared.computeIfAbsent(kind, k -> new LinkedHashMap<>()).put(name, value);
        return this;
    }

    //@if redirects
    /** Follows up to this many redirects (-L); none by default, as in curl. */
    public Connection followRedirects(int most) {
        redirects = most;
        return this;
    }

    //@end

    public Connection connectTimeout(long milliseconds) {
        builder.connectTimeout(Duration.ofMillis(milliseconds));
        return this;
    }

    public Connection timeout(long milliseconds) {
        timeout = Duration.ofMillis(milliseconds);
        return this;
    }

    public Connection proxy(String scheme, String host, int port) {
        builder.proxy(ProxySelector.of(new InetSocketAddress(host, port)));
        return this;
    }

    public Connection proxyLogin(String user, String password) {
        builder.authenticator(new Authenticator() {
            @Override
            protected PasswordAuthentication getPasswordAuthentication() {
                return getRequestorType() == RequestorType.PROXY
                        ? new PasswordAuthentication(user, password.toCharArray())
                        : null;
            }
        });
        return this;
    }

    /** Accepts any certificate (curl -k). Use it against test environments only. */
    public Connection insecure() {
        trust = new TrustManager[] {new AnyCertificate()};
        return this;
    }

    /** Takes every certificate, whatever name is on it. The extended kind leaves the checks of all other connections on. */
    private static final class AnyCertificate extends X509ExtendedTrustManager {
        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) {
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType, Socket socket) {
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType, SSLEngine engine) {
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) {
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType, Socket socket) {
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType, SSLEngine engine) {
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    /** The client certificate, from a .p12 file. */
    public Connection certificate(String p12, String password) {
        try (InputStream in = Files.newInputStream(Path.of(p12))) {
            KeyStore store = KeyStore.getInstance("PKCS12");
            store.load(in, password.toCharArray());
            KeyManagerFactory factory = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            factory.init(store, password.toCharArray());
            keys = factory.getKeyManagers();
            return this;
        } catch (Exception e) {
            throw new IllegalStateException("Could not read the client certificate " + p12 + ": " + e.getMessage());
        }
    }

    /** A private certificate authority, from a .pem file. */
    public Connection authority(String pem) {
        try (InputStream in = Files.newInputStream(Path.of(pem))) {
            KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
            store.load(null, null);
            int n = 0;
            for (java.security.cert.Certificate one : CertificateFactory.getInstance("X.509").generateCertificates(in)) {
                store.setCertificateEntry("ca" + n++, one);
            }
            TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            factory.init(store);
            trust = factory.getTrustManagers();
            return this;
        } catch (Exception e) {
            throw new IllegalStateException("Could not read the certificate authority " + pem + ": " + e.getMessage());
        }
    }

    public ApiRequest request(String method, String path) {
        return new ApiRequest(this, method, path);
    }

    /** The shared values of one kind with the request's own over them. */
    Map<String, Object> with(String kind, Map<String, Object> own) {
        Map<String, Object> out = new LinkedHashMap<>(shared.getOrDefault(kind, Map.of()));
        out.putAll(own);
        return out;
    }

    String url(String path) {
        return baseUrl + path;
    }

    private synchronized HttpClient client() throws Exception {
        if (client == null) {
            if (keys != null || trust != null) {
                SSLContext context = SSLContext.getInstance("TLS");
                context.init(keys, trust, new SecureRandom());
                builder.sslContext(context);
            }
            client = builder.build();
        }
        return client;
    }

    ApiResponse send(String method, String path, Map<String, String> headers, byte[] body, Map<String, ApiRequest.Part> parts)
            throws Exception {
        //@if redirects
        String url = url(path);
        long took = 0;
        for (int hops = 0; ; hops++) {
            ApiResponse response = once(method, url, headers, body, parts).after(took);
            took = response.milliseconds();
            Redirect next = redirects == 0 ? null : Redirect.of(response.status(), response.header("Location"), url, method);
            if (next == null) {
                return response;
            }
            if (hops == redirects) {
                throw new AssertionError("Request failed: more than " + redirects + " redirects");
            }
            url = next.url;
            method = next.method;
            headers = next.headers(headers);
            if (!next.withBody) {
                body = null;
                parts = Map.of();
            }
        }
        //@end
        //@if !redirects
        return once(method, url(path), headers, body, parts);
        //@end
    }

    private ApiResponse once(String method, String url, Map<String, String> headers, byte[] body, Map<String, ApiRequest.Part> parts)
            throws Exception {
        // java.net.URI refuses characters that curl sends as they are (a|b), and its error shows the whole address.
        int slash = url.indexOf('/', url.indexOf("://") + 3);
        if (slash > 0) {
            url = url.substring(0, slash) + escaped(url.substring(slash));
        }
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(url));
        if (timeout != null) {
            request.timeout(timeout);
        }
        byte[] content = body;
        if (!parts.isEmpty()) {
            String boundary = "CurlCraftBoundary" + UUID.randomUUID();
            content = multipart(parts, boundary);
            headers.keySet().removeIf("Content-Type"::equalsIgnoreCase);
            headers.put("Content-Type", "multipart/form-data; boundary=" + boundary);
        }
        for (Map.Entry<String, String> header : headers.entrySet()) {
            if (RESTRICTED.contains(header.getKey().toLowerCase())) {
                continue;
            }
            if (!header.getValue().matches("[\\t\\x20-\\x7E\\x80-\\xFF]*")) {
                throw new IllegalArgumentException("The header " + header.getKey() + " has a line break or a character that a header can't carry");
            }
            request.header(header.getKey(), header.getValue());
        }
        request.method(method, content == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(content));
        long start = System.nanoTime();
        HttpResponse<String> response;
        try {
            response = client().send(request.build(), HttpResponse.BodyHandlers.ofString());
        } catch (IOException e) {
            throw new AssertionError("Request failed: " + e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + Env.mask(e.getMessage())));
        }
        return new ApiResponse(response.statusCode(), response.headers().map(), response.body(), (System.nanoTime() - start) / 1_000_000);
    }

    private static String escaped(String path) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < path.length(); i++) {
            char c = path.charAt(i);
            boolean bad = c <= ' ' || "\"<>\\^`{|}[]".indexOf(c) >= 0 || (c == '%' && !path.substring(i).matches("(?s)%[0-9A-Fa-f]{2}.*"));
            out.append(bad ? String.format("%%%02X", (int) c) : String.valueOf(c));
        }
        return out.toString();
    }

    private static byte[] multipart(Map<String, ApiRequest.Part> parts, String boundary) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (Map.Entry<String, ApiRequest.Part> entry : parts.entrySet()) {
            ApiRequest.Part part = entry.getValue();
            StringBuilder head = new StringBuilder("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"")
                    .append(entry.getKey().replaceAll("#\\d+$", "")).append('"');
            if (part.file != null) {
                head.append("; filename=\"").append(Path.of(part.file).getFileName()).append('"');
            }
            String type = part.type != null ? part.type : part.file != null ? "application/octet-stream" : null;
            if (type != null) {
                head.append("\r\nContent-Type: ").append(type);
            }
            out.write(head.append("\r\n\r\n").toString().getBytes(StandardCharsets.UTF_8));
            out.write(part.file != null ? Files.readAllBytes(Path.of(part.file)) : part.text.getBytes(StandardCharsets.UTF_8));
            out.write("\r\n".getBytes(StandardCharsets.UTF_8));
        }
        out.write(("--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return out.toByteArray();
    }
}
