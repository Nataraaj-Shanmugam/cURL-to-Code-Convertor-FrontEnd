package support;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/** One request, built up part by part. send() puts in what the case changes, then sends it. */
public final class ApiRequest {
    private final Connection connection;
    private final String method;
    private final String path;
    private final Map<String, Object> pathValues = new LinkedHashMap<>();
    private final Map<String, Object> query = new LinkedHashMap<>();
    private final Map<String, Object> headers = new LinkedHashMap<>();
    private final Map<String, Object> cookies = new LinkedHashMap<>();
    private final Map<String, Object> form = new LinkedHashMap<>();
    private final Map<String, Part> parts = new LinkedHashMap<>();
    private byte[] body;
    private String bodyText;
    private Case row;
    //@if signed
    private boolean signed;
    //@end

    /** A part of a multipart body: a text, or the path of a file. */
    static final class Part {
        final String text;
        final String file;
        final String type;

        Part(String text, String file, String type) {
            this.text = text;
            this.file = file;
            this.type = type;
        }
    }

    ApiRequest(Connection connection, String method, String path) {
        this.connection = connection;
        this.method = method;
        this.path = path;
    }

    /** The value of a {name} in the path. */
    public ApiRequest path(String name, String value) {
        pathValues.put(name, value);
        return this;
    }

    /** A query parameter; "tag#2" is the second one called tag. */
    public ApiRequest query(String name, String value) {
        query.put(name, value);
        return this;
    }

    public ApiRequest queries(Map<String, String> values) {
        query.putAll(values);
        return this;
    }

    public ApiRequest header(String name, String value) {
        headers.put(name, value);
        return this;
    }

    public ApiRequest headers(Map<String, String> values) {
        headers.putAll(values);
        return this;
    }

    public ApiRequest cookie(String name, String value) {
        cookies.put(name, value);
        return this;
    }

    public ApiRequest cookies(Map<String, String> values) {
        cookies.putAll(values);
        return this;
    }

    /** A field of a form body; "tag#2" is the second one called tag. */
    public ApiRequest form(String name, String value) {
        form.put(name, value);
        return this;
    }

    /** A text field of a multipart body. */
    public ApiRequest part(String name, String value, String type) {
        parts.put(name, new Part(value, null, type));
        return this;
    }

    /** A file of a multipart body, read from the folder the tests run from. */
    public ApiRequest file(String name, String file, String type) {
        parts.put(name, new Part(null, file, type));
        return this;
    }

    public ApiRequest body(String text) {
        bodyText = text;
        body = text.getBytes(StandardCharsets.UTF_8);
        return this;
    }

    public ApiRequest bodyFile(String file) throws java.io.IOException {
        bodyText = "@" + file;
        body = Files.readAllBytes(Paths.get(file));
        return this;
    }

    /** The row whose changes this request gets. */
    public ApiRequest with(Case row) {
        this.row = row;
        return this;
    }

    //@if signed
    /** Passes the finished request through Custom.sign before it is sent. */
    public ApiRequest signed() {
        signed = true;
        return this;
    }

    //@end
    public ApiResponse send() throws Exception {
        String url = path;
        for (Map.Entry<String, Object> value : values("path", pathValues).entrySet()) {
            url = url.replace("{" + value.getKey() + "}", Env.urlText(String.valueOf(value.getValue())));
        }
        String queryText = pairs(values("query", connection.with("query", query)), true);
        if (!queryText.isEmpty()) {
            url += "?" + queryText;
        }
        Map<String, String> sent = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        Map<String, String> all = new LinkedHashMap<>();
        values("header", connection.with("header", headers)).forEach((name, value) -> {
            if (sent.put(name, "") == null) {
                all.put(name, String.valueOf(value));
            }
        });
        List<String> cookie = new ArrayList<>();
        values("cookie", connection.with("cookie", cookies)).forEach((name, value) -> cookie.add(name + "=" + value));
        if (!cookie.isEmpty()) {
            all.put("Cookie", String.join("; ", cookie));
        }
        if (!form.isEmpty()) {
            body(pairs(values("form", form), false));
        }
        Map<String, Part> multipart = multipart();
        //@if signed
        if (signed) {
            Custom.Signed result = Custom.sign(method, url, all, bodyText == null ? "" : bodyText);
            all.putAll(result.headers);
            if (bodyText != null && !bodyText.equals(result.body)) {
                body(result.body);
            }
        }
        //@end
        List<String> curlForm = new ArrayList<>();
        multipart.forEach((name, part) -> curlForm.add(name.replaceAll("#\\d+$", "") + "=" + (part.file == null ? part.text : "@" + part.file)
                + (part.type == null ? "" : ";type=" + part.type)));
        Curl.remember(method, connection.url(url), all, bodyText, curlForm);
        ApiResponse response = connection.send(method, url, all, body, multipart);
        Curl.answered(response.status(), response.body());
        return response;
    }

    private Map<String, Object> values(String kind, Map<String, Object> request) {
        return row == null ? request : row.values(kind, request);
    }

    private Map<String, Part> multipart() {
        if (row == null || parts.isEmpty()) {
            return parts;
        }
        Map<String, Object> texts = new LinkedHashMap<>();
        parts.forEach((name, part) -> texts.put(name, part.file == null ? part.text : part.file));
        Map<String, Part> out = new LinkedHashMap<>();
        row.values("part", texts).forEach((name, value) -> {
            Part given = parts.get(name);
            String text = String.valueOf(value);
            String type = given == null ? null : given.type;
            if (given == null || given.file == null) {
                out.put(name, new Part(text, null, type));
                return;
            }
            // Another file of a row can bring its type: b.txt;type=text/plain
            int at = text.indexOf(";type=");
            out.put(name, at < 0 ? new Part(null, text, type) : new Part(null, text.substring(0, at), text.substring(at + 6)));
        });
        return out;
    }

    private static String pairs(Map<String, Object> values, boolean address) {
        List<String> out = new ArrayList<>();
        values.forEach((name, value) -> {
            String plain = name.replaceAll("#\\d+$", "");
            String text = String.valueOf(value);
            out.add(address ? Env.urlText(plain) + "=" + Env.urlText(text) : Env.formText(plain) + "=" + Env.formText(text));
        });
        return String.join("&", out);
    }
}
