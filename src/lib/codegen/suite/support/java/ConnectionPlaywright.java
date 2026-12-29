package support;

import com.microsoft.playwright.APIRequest;
import com.microsoft.playwright.APIRequestContext;
import com.microsoft.playwright.APIResponse;
import com.microsoft.playwright.Playwright;
import com.microsoft.playwright.PlaywrightException;
import com.microsoft.playwright.options.ClientCertificate;
import com.microsoft.playwright.options.FilePayload;
import com.microsoft.playwright.options.FormData;
import com.microsoft.playwright.options.HttpHeader;
import com.microsoft.playwright.options.Proxy;
import com.microsoft.playwright.options.RequestOptions;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.function.Consumer;

/** One host and how to talk to it: its Playwright settings, and what every request to it shares. */
public final class Connection {
    // Playwright objects belong to the thread that made them. API tests need no browser, so none is downloaded.
    private static final ConcurrentLinkedQueue<Playwright> OPEN = new ConcurrentLinkedQueue<>();
    private static final ThreadLocal<Playwright> PLAYWRIGHT = ThreadLocal.withInitial(() -> {
        Playwright playwright = Playwright.create(new Playwright.CreateOptions()
                .setEnv(Collections.singletonMap("PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD", "1")));
        OPEN.add(playwright);
        return playwright;
    });

    static {
        Runtime.getRuntime().addShutdownHook(new Thread(() -> OPEN.forEach(Playwright::close)));
    }

    private final String baseUrl;
    private final List<Consumer<APIRequest.NewContextOptions>> settings = new ArrayList<>();
    private final Map<String, Map<String, Object>> shared = new LinkedHashMap<>();
    private APIRequestContext yours;
    //@if redirects
    private int redirects;
    /** Where the last answer came from: the whole address, also when your own context added the host. */
    private String answeredAt;
    //@end
    private double timeout;

    public Connection(String baseUrl) {
        this.baseUrl = baseUrl.replaceAll("/+$", "");
    }

    /** A connection that uses a request context of your own. */
    public static Connection of(APIRequestContext yours, String baseUrl) {
        Connection connection = new Connection(baseUrl);
        connection.yours = yours;
        return connection;
    }

    private APIRequestContext open() {
        APIRequest.NewContextOptions options = new APIRequest.NewContextOptions();
        settings.forEach(setting -> setting.accept(options));
        return PLAYWRIGHT.get().request().newContext(options);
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
    /** The time a whole request may take. */
    public Connection timeout(long milliseconds) {
        timeout = milliseconds;
        return this;
    }

    public Connection proxy(String scheme, String host, int port) {
        settings.add(options -> options.setProxy(new Proxy(scheme + "://" + host + ":" + port)));
        return this;
    }

    public Connection proxyLogin(String user, String password) {
        settings.add(options -> options.proxy.setUsername(user).setPassword(password));
        return this;
    }

    /** Accepts any certificate (curl -k). Use it against test environments only. */
    public Connection insecure() {
        settings.add(options -> options.setIgnoreHTTPSErrors(true));
        return this;
    }

    /** The client certificate: a .pem file and its key. */
    public Connection certificate(String pem, String key, String password) {
        return certificate(origin -> {
            ClientCertificate one = new ClientCertificate(origin).setCertPath(Paths.get(pem)).setKeyPath(Paths.get(key));
            return password.isEmpty() ? one : one.setPassphrase(password);
        });
    }

    /** The client certificate from a .p12 file. */
    public Connection certificate(String p12, String password) {
        return certificate(origin -> new ClientCertificate(origin).setPfxPath(Paths.get(p12)).setPassphrase(password));
    }

    private Connection certificate(java.util.function.Function<String, ClientCertificate> make) {
        URI uri = URI.create(baseUrl);
        // It has to be the exact origin the requests go to.
        String origin = uri.getScheme() + "://" + uri.getAuthority();
        settings.add(options -> options.setClientCertificates(Collections.singletonList(make.apply(origin))));
        return this;
    }

    public ApiRequest request(String method, String path) {
        return new ApiRequest(this, method, path);
    }

    /** The shared values of one kind with the request's own over them. */
    Map<String, Object> with(String kind, Map<String, Object> own) {
        Map<String, Object> out = new LinkedHashMap<>(shared.getOrDefault(kind, Collections.emptyMap()));
        out.putAll(own);
        return out;
    }

    String url(String path) {
        return baseUrl + path;
    }

    ApiResponse send(String method, String path, Map<String, String> headers, byte[] body, Map<String, ApiRequest.Part> parts)
            throws Exception {
        //@if redirects
        String url = url(path);
        long took = 0;
        for (int hops = 0; ; hops++) {
            ApiResponse response = once(method, url, headers, body, parts).after(took);
            url = answeredAt;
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
                parts = Collections.emptyMap();
            }
        }
        //@end
        //@if !redirects
        return once(method, url(path), headers, body, parts);
        //@end
    }

    private ApiResponse once(String method, String url, Map<String, String> headers, byte[] body, Map<String, ApiRequest.Part> parts)
            throws Exception {
        RequestOptions options = RequestOptions.create().setMethod(method).setMaxRedirects(0);
        if (timeout > 0) {
            options.setTimeout(timeout);
        }
        if (!parts.isEmpty()) {
            FormData form = FormData.create();
            for (Map.Entry<String, ApiRequest.Part> entry : parts.entrySet()) {
                ApiRequest.Part part = entry.getValue();
                String name = entry.getKey().replaceAll("#\\d+$", "");
                if (part.file == null) {
                    form.append(name, part.text);
                } else {
                    Path file = Paths.get(part.file);
                    form.append(name, new FilePayload(file.getFileName().toString(),
                            part.type == null ? "application/octet-stream" : part.type, Files.readAllBytes(file)));
                }
            }
            headers.keySet().removeIf("Content-Type"::equalsIgnoreCase);
            options.setMultipart(form);
        } else if (body != null) {
            options.setData(body);
        }
        headers.forEach(options::setHeader);
        // A context of its own, so a cookie of one answer doesn't go out with the next request, as in curl.
        APIRequestContext context = yours == null ? open() : yours;
        long start = System.nanoTime();
        try {
            APIResponse response = context.fetch(url, options);
            String text = response.text();
            //@if redirects
            answeredAt = response.url();
            //@end
            long milliseconds = (System.nanoTime() - start) / 1_000_000;
            Map<String, List<String>> answered = new LinkedHashMap<>();
            for (HttpHeader header : response.headersArray()) {
                answered.computeIfAbsent(header.name.toLowerCase(), k -> new ArrayList<>()).add(header.value);
            }
            response.dispose();
            return new ApiResponse(response.status(), answered, text, milliseconds);
        } catch (PlaywrightException e) {
            // Playwright's own error ends with a log of every header sent, secrets included.
            throw new AssertionError("Request failed: " + Env.mask(String.valueOf(e.getMessage()).split("Call log:")[0].trim()));
        } finally {
            if (yours == null) {
                context.dispose();
            }
        }
    }
}
