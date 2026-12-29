package support;

import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;

/** What curl -L sends after a redirect. */
final class Redirect {
    final String url;
    final String method;
    /** False when a POST became a GET. */
    final boolean withBody;
    /** False when the redirect goes to another host, which gets no sign-in. */
    final boolean sameHost;

    private Redirect(String url, String method, boolean withBody, boolean sameHost) {
        this.url = url;
        this.method = method;
        this.withBody = withBody;
        this.sameHost = sameHost;
    }

    /** The next request, or null when the answer sends it nowhere. */
    static Redirect of(int status, String location, String url, String method) {
        if (location == null || (status != 301 && status != 302 && status != 303 && status != 307 && status != 308)) {
            return null;
        }
        URI from = URI.create(url);
        StringBuilder address = new StringBuilder();
        for (char c : location.trim().toCharArray()) {
            address.append(c <= ' ' || "\"<>\\^`{|}".indexOf(c) >= 0 ? String.format("%%%02X", (int) c) : String.valueOf(c));
        }
        URI to = from.resolve(address.toString());
        boolean get = status == 303 ? !method.equals("HEAD") : status < 303 && method.equals("POST");
        return new Redirect(to.toString(), get ? "GET" : method, !get,
                from.getScheme().equalsIgnoreCase(to.getScheme()) && from.getAuthority().equalsIgnoreCase(to.getAuthority()));
    }

    /** The headers that go along. */
    Map<String, String> headers(Map<String, String> before) {
        Map<String, String> out = new LinkedHashMap<>(before);
        out.keySet().removeIf(name -> name.equalsIgnoreCase("Host")
                || (!sameHost && (name.equalsIgnoreCase("Authorization") || name.equalsIgnoreCase("Cookie")))
                || (!withBody && (name.equalsIgnoreCase("Content-Type") || name.equalsIgnoreCase("Content-Length"))));
        return out;
    }
}
