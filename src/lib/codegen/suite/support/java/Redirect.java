package support;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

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
        if (location.trim().isEmpty()) {
            return null;
        }
        String from = clean(url);
        String to = resolve(from, location.trim());
        boolean get = status == 303 ? !method.equals("HEAD") : status < 303 && method.equals("POST");
        return new Redirect(to, get ? "GET" : method, !get, origin(from).equalsIgnoreCase(origin(to)));
    }

    /** An address relative to another one, as RFC 3986 says ({@code URI.resolve} is wrong for "?page=2"). */
    private static String resolve(String from, String location) {
        String origin = origin(from);
        String rest = from.substring(origin.length()).replaceAll("#.*", "");
        String path = rest.replaceAll("\\?.*", "");
        if (location.matches("[A-Za-z][A-Za-z0-9+.-]*:.*")) {
            return clean(location);
        }
        if (location.startsWith("//")) {
            return clean(origin.substring(0, origin.indexOf(':') + 1) + location);
        }
        if (location.startsWith("?")) {
            return clean(origin + path + location);
        }
        if (location.startsWith("#")) {
            return clean(origin + rest + location);
        }
        String full = location.startsWith("/") ? location : path.substring(0, path.lastIndexOf('/') + 1) + location;
        if (!full.startsWith("/")) {
            full = "/" + full;
        }
        int query = full.replace('#', '?').indexOf('?');
        String end = query < 0 ? "" : full.substring(query);
        Deque<String> parts = new ArrayDeque<>();
        String[] steps = (query < 0 ? full : full.substring(0, query)).split("/", -1);
        for (int i = 1; i < steps.length; i++) {
            boolean dots = steps[i].equals(".") || steps[i].equals("..");
            if (steps[i].equals("..") && !parts.isEmpty()) {
                parts.removeLast();
            }
            if (!dots) {
                parts.addLast(steps[i]);
            } else if (i == steps.length - 1) {
                parts.addLast("");
            }
        }
        return clean(origin + "/" + String.join("/", parts) + end);
    }

    /** Scheme, host and port. */
    private static String origin(String url) {
        Matcher origin = Pattern.compile("^[A-Za-z][A-Za-z0-9+.-]*://[^/?#]*").matcher(url);
        return origin.find() ? origin.group() : "";
    }

    /** An address with the signs that Java refuses in one encoded. */
    private static String clean(String url) {
        int start = origin(url).length();
        StringBuilder out = new StringBuilder(url.substring(0, start));
        for (int i = start; i < url.length(); i++) {
            char c = url.charAt(i);
            boolean lone = c == '%' && !url.substring(i).matches("(?s)%[0-9A-Fa-f]{2}.*");
            out.append(lone || c <= ' ' || "\"<>\\^`{|}[]".indexOf(c) >= 0 ? String.format("%%%02X", (int) c) : String.valueOf(c));
        }
        return out.toString();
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
