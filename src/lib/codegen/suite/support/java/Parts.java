package support;

//@if files
import io.restassured.builder.MultiPartSpecBuilder;
//@end
import io.restassured.specification.RequestSpecification;
//@if files
import java.io.File;
//@end
import java.util.LinkedHashMap;
import java.util.Map;

/** The parts of a request that a row can change, as a specification with the row's changes in it. */
public final class Parts {
    private final Case row;
    private final RequestSpecification base;
    private final Map<String, Map<String, Object>> parts = new LinkedHashMap<>();
    //@if files
    private final Map<String, String> types = new LinkedHashMap<>();
    private final Map<String, String> files = new LinkedHashMap<>();
    //@end

    private Parts(Case row, RequestSpecification base) {
        this.row = row;
        this.base = base;
    }

    /** The changes of {@code row}, on top of what every request has. */
    public static Parts of(Case row, RequestSpecification base) {
        return new Parts(row, base);
    }

    public Parts headers(Map<String, String> values) {
        values.forEach(this::header);
        return this;
    }

    public Parts header(String name, String value) {
        return put("header", name, value);
    }

    public Parts queries(Map<String, String> values) {
        values.forEach(this::query);
        return this;
    }

    /** A query parameter; "tag#2" is the second one called tag. */
    public Parts query(String name, String value) {
        return put("query", name, value);
    }

    public Parts cookies(Map<String, String> values) {
        values.forEach(this::cookie);
        return this;
    }

    public Parts cookie(String name, String value) {
        return put("cookie", name, value);
    }

    /** The value of a {name} in the path. */
    public Parts path(String name, String value) {
        return put("path", name, value);
    }

    /** A field of a form body; "tag#2" is the second one called tag. */
    public Parts form(String name, String value) {
        return put("form", name, value);
    }

    //@if files
    /** A text field of a multipart body. */
    public Parts part(String name, String value, String type) {
        types.put(name, type);
        return put("part", name, value);
    }

    /** A file of a multipart body, read from the folder the tests run from. */
    public Parts file(String name, String file, String type) {
        files.put(name, file);
        types.put(name, type);
        return put("part", name, file);
    }

    //@end
    public RequestSpecification spec() {
        changed("header").forEach((name, value) -> {
            if (name.equalsIgnoreCase("Content-Type")) {
                base.contentType(value);
            } else {
                base.header(name, value);
            }
        });
        changed("query").forEach((name, value) -> base.queryParam(plain(name), value));
        changed("cookie").forEach((name, value) -> base.cookie(name, value));
        changed("path").forEach((name, value) -> base.pathParam(name, value));
        changed("form").forEach((name, value) -> base.formParam(plain(name), value));
        //@if files
        changed("part").forEach((name, value) -> {
            String type = types.get(name);
            // Another file of a row can bring its type: b.txt;type=text/plain
            int at = files.containsKey(name) ? value.indexOf(";type=") : -1;
            File file = files.containsKey(name) ? new File(at < 0 ? value : value.substring(0, at)) : null;
            if (at >= 0) {
                type = value.substring(at + 6);
            }
            MultiPartSpecBuilder part = file == null ? new MultiPartSpecBuilder(value) : new MultiPartSpecBuilder(file).fileName(file.getName());
            part.controlName(plain(name));
            if (!value.matches("\\p{ASCII}*")) {
                // REST Assured would write a question mark for each other letter.
                part.charset("UTF-8");
            }
            part.mimeType(type == null ? "text/plain" : type);
            base.multiPart(part.build());
        });
        //@end
        return base;
    }

    private Parts put(String kind, String name, String value) {
        parts.computeIfAbsent(kind, k -> new LinkedHashMap<>()).put(name, value);
        return this;
    }

    private Map<String, String> changed(String kind) {
        Map<String, String> out = new LinkedHashMap<>();
        row.values(kind, parts.getOrDefault(kind, new LinkedHashMap<>())).forEach((name, value) -> out.put(name, String.valueOf(value)));
        return out;
    }

    /** The name without the #2 that tells a repeated one apart. */
    private static String plain(String name) {
        return name.replaceAll("#\\d+$", "");
    }
}
