package support;

//@if json
import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.util.function.Predicate;
//@end
import java.util.ArrayList;
import java.util.List;
//@if xml
import java.io.StringReader;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.xpath.XPathConstants;
import javax.xml.xpath.XPathFactory;
import org.w3c.dom.Node;
import org.xml.sax.InputSource;
//@end

/** Checks on one answer. All of them run, and verify() reports every one that failed. */
public final class Checks {
    private final String body;
    private final List<String> failures = new ArrayList<>();
    //@if json
    private JsonNode json;
    //@end

    public Checks(String body) {
        this.body = body == null ? "" : body;
    }

    /** Fails with every check that didn't hold, one line each. */
    public void verify() {
        if (!failures.isEmpty()) {
            throw new AssertionError(Env.maskAnswer(String.join("\n", failures)));
        }
    }

    public Checks contains(String text) {
        return that(body.contains(text), "the answer should contain " + quote(text));
    }

    public Checks empty() {
        return that(body.trim().isEmpty(), "the answer should be empty, it was " + quote(shorten(body)));
    }

    /** A header of the answer. A Content-Type is compared without its charset. */
    public Checks header(String name, String actual, String expected) {
        String value = actual == null ? null : actual;
        if (value != null && name.equalsIgnoreCase("Content-Type") && !expected.contains(";")) {
            value = value.split(";")[0].trim();
        }
        return that(expected.equalsIgnoreCase(value), "header " + name + " should be " + quote(expected) + ", it was "
                + (actual == null ? "missing" : quote(actual)));
    }

    public Checks fasterThan(long milliseconds, long actual) {
        return that(actual < milliseconds, "the answer took " + actual + " ms, more than " + milliseconds + " ms");
    }

    //@if json
    public Checks there(String path) {
        return that(!at(path).isMissingNode(), path + " should be in the answer");
    }

    public Checks absent(String path) {
        return that(at(path).isMissingNode(), path + " should not be in the answer");
    }

    public Checks text(String path) {
        return type(path, "text");
    }

    public Checks number(String path) {
        return type(path, "number");
    }

    public Checks bool(String path) {
        return type(path, "bool");
    }

    public Checks object(String path) {
        return type(path, "object");
    }

    public Checks list(String path) {
        return type(path, "list");
    }

    /** When the field is in the answer, it has this type: "text", "number", "bool", "object" or "list". */
    public Checks optional(String path, String type) {
        return at(path).isMissingNode() ? this : type(path, type);
    }

    /** The value at {@code path} equals {@code expected}: numbers by value, everything else exactly. */
    public Checks equal(String path, Object expected) {
        JsonNode want = Json.node(expected);
        return that(Json.same(at(path), want), path + " should be " + Json.write(want) + ", it was " + shown(path));
    }

    /** The value equals the one the request was sent with, when it was sent with one. */
    public Checks sent(String path, JsonNode value) {
        return value.isMissingNode() ? this : equal(path, value);
    }

    /** The same for a value from the address, a header or a form, which is text on its way out. */
    public Checks sentText(String path, String value) {
        return value == null ? this : that(!at(path).isMissingNode() && Json.text(at(path)).equals(value),
                path + " should be " + quote(value) + ", it was " + shown(path));
    }

    public Checks oneOf(String path, Object... values) {
        JsonNode actual = at(path);
        boolean found = false;
        for (Object value : values) {
            found |= Json.same(actual, Json.node(value));
        }
        return that(found, path + " should be one of " + Json.write(values) + ", it was " + shown(path));
    }

    public Checks above(String path, String number) {
        return compare(path, number, "above", c -> c > 0);
    }

    public Checks below(String path, String number) {
        return compare(path, number, "below", c -> c < 0);
    }

    public Checks length(String path, int items) {
        return that(at(path).isArray() && at(path).size() == items,
                path + " should have " + items + " items, it was " + shown(path));
    }

    /** Every item of the list has {@code item} (a pointer inside the item) of this type. */
    public Checks every(String path, String item, String type) {
        JsonNode list = at(path);
        if (!list.isArray()) {
            return that(false, path + " should be a list, it was " + shown(path));
        }
        for (int i = 0; i < list.size(); i++) {
            type(path + "/" + i + item, type);
        }
        return this;
    }

    /** "uuid", "date", "date-time" or "email". */
    public Checks format(String path, String format) {
        String pattern = format.equals("uuid") ? "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
                : format.equals("date") ? "\\d{4}-\\d{2}-\\d{2}"
                : format.equals("date-time")
                        ? "\\d{4}-\\d{2}-\\d{2}[Tt ]\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?([Zz]|[+-]\\d{2}:?\\d{2})?"
                : "[^@\\s]+@[^@\\s]+";
        return that(at(path).isTextual() && at(path).textValue().matches(pattern),
                path + " should be a " + format + ", it was " + shown(path));
    }

    /** GraphQL answers 200 for a failed query too, with the reasons under "errors". */
    public Checks noErrors() {
        JsonNode errors = at("/errors");
        return that(errors.isMissingNode() || errors.isNull() || errors.isEmpty(), "the answer has errors: " + shown("/errors"));
    }

    private Checks type(String path, String type) {
        JsonNode value = at(path);
        boolean right = type.equals("text") ? value.isTextual()
                : type.equals("number") ? value.isNumber()
                : type.equals("bool") ? value.isBoolean()
                : type.equals("object") ? value.isObject()
                : value.isArray();
        return that(right, path + " should be " + (type.equals("bool") ? "true or false" : type.equals("text") ? "text" : type.equals("object") ? "an object" : "a " + type)
                + ", it was " + shown(path));
    }

    private Checks compare(String path, String number, String word, Predicate<Integer> right) {
        JsonNode value = at(path);
        return that(value.isNumber() && right.test(Json.number(value).compareTo(new BigDecimal(number))),
                path + " should be " + word + " " + number + ", it was " + shown(path));
    }

    private JsonNode at(String path) {
        if (json == null) {
            try {
                json = Json.parse(body);
            } catch (IllegalArgumentException e) {
                throw new AssertionError(body.trim().isEmpty() ? "The answer is empty" : "The answer is not JSON: " + Env.maskAnswer(shorten(body)));
            }
        }
        return Json.at(json, path);
    }

    private String shown(String path) {
        JsonNode value = at(path);
        if (value.isMissingNode() || value.isNull()) {
            return value.isNull() ? "null" : "missing";
        }
        // A field that looks like a secret keeps its value to itself.
        String named = "\"" + path.substring(path.lastIndexOf('/') + 1) + "\":";
        return Env.maskAnswer(named + shorten(Json.write(value))).substring(named.length());
    }

    //@end
    //@if xml
    /** The element or attribute at an XPath such as /order/id or /order/@id. */
    public Checks xmlThere(String path) {
        return that(xml(path) != null, path + " should be in the answer");
    }

    public Checks xmlEqual(String path, String expected) {
        String actual = xml(path);
        return that(expected.equals(actual), path + " should be " + quote(expected) + ", it was "
                + (actual == null ? "missing" : quote(shorten(actual))));
    }

    private String xml(String path) {
        try {
            DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
            factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
            // Names without their prefix: /Envelope/Body matches <soap:Envelope><soap:Body>.
            factory.setNamespaceAware(true);
            StringBuilder query = new StringBuilder();
            for (String step : path.substring(1).split("/")) {
                boolean attribute = step.startsWith("@");
                String name = step.replaceAll("^@|\\[\\d+]$|^.*:", "");
                String index = step.replaceAll("^[^\\[]*", "");
                query.append(attribute ? "/@*" : "/*").append("[local-name()='").append(name).append("']").append(index);
            }
            Node node = (Node) XPathFactory.newInstance().newXPath().evaluate(query.toString(),
                    factory.newDocumentBuilder().parse(new InputSource(new StringReader(body))), XPathConstants.NODE);
            return node == null ? null : node.getTextContent();
        } catch (Exception e) {
            throw new AssertionError("The answer is not XML: " + Env.maskAnswer(shorten(body)));
        }
    }

    //@end
    private Checks that(boolean holds, String message) {
        if (!holds) {
            failures.add(message);
        }
        return this;
    }

    private static String quote(String text) {
        return "\"" + text + "\"";
    }

    private static String shorten(String text) {
        return text.length() > 300 ? text.substring(0, 300) + "…" : text;
    }
}
