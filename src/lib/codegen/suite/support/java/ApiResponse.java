package support;

import java.util.List;
import java.util.Map;

/** The answer to a request. */
public final class ApiResponse {
    private final int status;
    private final Map<String, List<String>> headers;
    private final String body;
    private final long milliseconds;

    ApiResponse(int status, Map<String, List<String>> headers, String body, long milliseconds) {
        this.status = status;
        this.headers = headers;
        this.body = body;
        this.milliseconds = milliseconds;
    }

    public int status() {
        return status;
    }

    public String body() {
        return body;
    }

    /** How long the answer took. */
    public long milliseconds() {
        return milliseconds;
    }

    //@if redirects
    /** The same answer, with the time of the redirects before it. */
    ApiResponse after(long earlier) {
        return new ApiResponse(status, headers, body, milliseconds + earlier);
    }

    //@end
    /** The first value of a header, or null. */
    public String header(String name) {
        for (Map.Entry<String, List<String>> header : headers.entrySet()) {
            if (name.equalsIgnoreCase(header.getKey()) && !header.getValue().isEmpty()) {
                return header.getValue().get(0);
            }
        }
        return null;
    }

    /** The value a Set-Cookie header gives to a cookie, or null. */
    public String cookie(String name) {
        for (Map.Entry<String, List<String>> header : headers.entrySet()) {
            if (!"Set-Cookie".equalsIgnoreCase(header.getKey())) {
                continue;
            }
            for (String line : header.getValue()) {
                if (line.startsWith(name + "=")) {
                    return line.substring(name.length() + 1).split(";", 2)[0];
                }
            }
        }
        return null;
    }
}
