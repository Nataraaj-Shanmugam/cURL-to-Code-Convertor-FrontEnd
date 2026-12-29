package support;

//@if json
import com.fasterxml.jackson.databind.JsonNode;
//@end
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
//@if data
import java.io.IOException;
import java.io.InputStream;
//@end

/**
 * One row of a data table: a name, and only what differs from the request. A place is a JSON Pointer in the body
 * (/contact/email), or "header X-Channel", "query limit", "path userId", "cookie sid", "form tag#2" (the second tag).
 */
public final class Case {
    private static final Object NOT_SENT = new Object();

    private final String name;
    private final Map<String, Object> changes = new LinkedHashMap<>();
    private final List<Integer> statuses = new ArrayList<>();
    private String answerContains;

    private Case(String name) {
        this.name = name;
    }

    public static Case named(String name) {
        return new Case(name);
    }

    /** Sends this value in the place of the request's own. */
    public Case set(String place, Object value) {
        changes.put(place, value);
        return this;
    }

    /** Leaves the value out of the request. */
    public Case notSent(String place) {
        changes.put(place, NOT_SENT);
        return this;
    }

    /** A value made inside the test: a secret, which must not be part of the row, or one that is new each run. */
    public Case make(String place, Supplier<?> value) {
        changes.put(place, value);
        return this;
    }

    /** The statuses this row expects, when they differ from the table's. */
    public Case expect(Integer... expected) {
        statuses.addAll(Arrays.asList(expected));
        return this;
    }

    /** A text the answer has to hold. */
    public Case contains(String text) {
        answerContains = text;
        return this;
    }

    public List<Integer> expected(Integer... table) {
        return statuses.isEmpty() ? Arrays.asList(table) : Collections.unmodifiableList(statuses);
    }

    /** Fails unless the answer's status is one that this row expects. */
    public void check(int status, Integer... table) {
        List<Integer> right = expected(table);
        if (!right.contains(status)) {
            throw new AssertionError("status should be " + right.toString().replaceAll("[\\[\\]]", "").replace(", ", " or ")
                    + ", it was " + status);
        }
    }

    /** The text the answer has to hold; empty when the row asks for none. */
    public String answerText() {
        return answerContains == null ? "" : answerContains;
    }

    /** The row's name, which is all that a report shows of it. */
    @Override
    public String toString() {
        return name;
    }

    //@if json
    /** The request's body with this row's values put in, then its "not sent" fields taken out. */
    public JsonNode body(JsonNode request) {
        JsonNode body = request;
        List<String> places = new ArrayList<>();
        for (String place : changes.keySet()) {
            if (place.isEmpty() || place.startsWith("/")) {
                places.add(place);
            }
        }
        // Parents before children.
        places.sort(Comparator.comparingInt(place -> place.split("/", -1).length));
        List<String> removals = new ArrayList<>();
        for (String place : places) {
            if (goneWithParent(place)) {
                continue;
            }
            if (changes.get(place) == NOT_SENT) {
                removals.add(place);
            } else {
                body = Json.set(body, place, value(place));
            }
        }
        // From the end, so that taking out /items/2 doesn't move /items/10.
        removals.sort(Case::fromTheEnd);
        for (String place : removals) {
            Json.remove(body, place);
        }
        return body;
    }

    /** Whether the row takes out the place's parent, or makes it something that holds nothing. */
    private boolean goneWithParent(String place) {
        for (int slash = place.lastIndexOf('/'); slash > 0; slash = place.lastIndexOf('/', slash - 1)) {
            String parent = place.substring(0, slash);
            if (changes.containsKey(parent)
                    && (changes.get(parent) == NOT_SENT || !Json.node(value(parent)).isContainerNode())) {
                return true;
            }
        }
        return false;
    }

    private static int fromTheEnd(String a, String b) {
        String[] left = a.split("/", -1);
        String[] right = b.split("/", -1);
        for (int i = 0; i < Math.min(left.length, right.length); i++) {
            if (!left[i].equals(right[i])) {
                boolean numbers = left[i].matches("\\d{1,9}") && right[i].matches("\\d{1,9}");
                return numbers
                        ? Integer.parseInt(right[i]) - Integer.parseInt(left[i])
                        : right[i].compareTo(left[i]);
            }
        }
        return right.length - left.length;
    }

    //@end
    /** The request's values of one kind ("header", "query", "path", "cookie", "form") with this row's changes. */
    public Map<String, Object> values(String kind, Map<String, ?> request) {
        Map<String, Object> out = new LinkedHashMap<>(request);
        for (String place : changes.keySet()) {
            if (!place.startsWith(kind + " ")) {
                continue;
            }
            String key = place.substring(kind.length() + 1);
            if (kind.equals("header")) {
                for (String given : request.keySet()) {
                    if (given.equalsIgnoreCase(key)) {
                        key = given;
                    }
                }
            }
            if (changes.get(place) == NOT_SENT) {
                out.remove(key);
            } else {
                out.put(key, String.valueOf(value(place)));
            }
        }
        return out;
    }

    //@if xml
    /** One value of an XML body, between the text around it; nothing at all when the row leaves it out. */
    public String part(String place, String before, String value, String after) {
        if (!changes.containsKey(place)) {
            return before + value + after;
        }
        return changes.get(place) == NOT_SENT ? "" : before + Env.xmlText(String.valueOf(value(place))) + after;
    }

    //@end
    //@if files
    /** The path of a file part; null when the row leaves it out. */
    public String file(String place, String request) {
        if (!changes.containsKey(place)) {
            return request;
        }
        return changes.get(place) == NOT_SENT ? null : String.valueOf(value(place));
    }

    //@end
    private Object value(String place) {
        Object value = changes.get(place);
        return value instanceof Supplier ? ((Supplier<?>) value).get() : value;
    }

    /** What the row sends in a place outside the body: the request's own text unless it changes it, null when left out. */
    public String text(String place, String request) {
        if (!changes.containsKey(place)) {
            return request;
        }
        return changes.get(place) == NOT_SENT ? null : String.valueOf(value(place));
    }

    /** The same text many times over: a value too long to write out. */
    public static String repeat(String text, int times) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < times; i++) {
            out.append(text);
        }
        return out.toString();
    }
    //@if data

    /** The rows of one list ("accepted", "rejected") of a data file in src/test/resources. */
    public static List<Case> load(String file, String list) {
        List<Case> rows = new ArrayList<>();
        for (JsonNode row : Json.at(Json.parse(read(file)), "/" + list)) {
            Case c = named(row.get("name").textValue());
            row.path("set").fields().forEachRemaining(e -> c.changes.put(e.getKey(), marked(e.getValue())));
            row.path("remove").forEach(place -> c.notSent(place.textValue()));
            row.path("expected").forEach(status -> c.statuses.add(status.intValue()));
            if (row.has("contains")) {
                c.contains(row.get("contains").textValue());
            }
            rows.add(c);
        }
        return rows;
    }

    /**
     * A value of a data file. {"$number": "10.00"} is a number that keeps its digits, {"$make": "Bearer ${env:NAME}"}
     * is made inside the test, {"$repeat": ["a", 500]} is long text, {"$value": …} is taken as it is.
     */
    private static Object marked(JsonNode value) {
        if (value.isObject() && value.size() == 1) {
            if (value.has("$number")) {
                return Json.parse(value.get("$number").textValue());
            }
            if (value.has("$repeat")) {
                return repeat(value.get("$repeat").get(0).textValue(), value.get("$repeat").get(1).intValue());
            }
            if (value.has("$value")) {
                return value.get("$value");
            }
            if (value.has("$make")) {
                String template = value.get("$make").textValue();
                return (Supplier<String>) () -> {
                    java.util.regex.Matcher m =
                            java.util.regex.Pattern.compile("\\$\\{env:(\\w+)}").matcher(template);
                    StringBuffer out = new StringBuffer();
                    while (m.find()) {
                        m.appendReplacement(out, java.util.regex.Matcher.quoteReplacement(Env.env(m.group(1))));
                    }
                    return m.appendTail(out).toString();
                };
            }
        }
        return value.isTextual() ? value.textValue() : value;
    }

    private static String read(String file) {
        try (InputStream in = Case.class.getResourceAsStream(file)) {
            if (in == null) {
                throw new IllegalStateException("There is no " + file + " in src/test/resources");
            }
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            for (int n = in.read(buffer); n > 0; n = in.read(buffer)) {
                out.write(buffer, 0, n);
            }
            return out.toString("UTF-8");
        } catch (IOException e) {
            throw new IllegalStateException("Could not read " + file, e);
        }
    }
    //@end
}
