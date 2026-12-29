package support;

import io.restassured.filter.Filter;
import io.restassured.filter.FilterContext;
import io.restassured.http.Header;
import io.restassured.response.Response;
import io.restassured.specification.FilterableRequestSpecification;
import io.restassured.specification.FilterableResponseSpecification;
import io.restassured.specification.MultiPartSpecification;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Remembers each request that REST Assured sends, for Curl. */
public final class CurlFilter implements Filter {
    @Override
    public Response filter(FilterableRequestSpecification request, FilterableResponseSpecification response, FilterContext context) {
        Map<String, String> headers = new LinkedHashMap<>();
        for (Header header : request.getHeaders()) {
            if (!header.getName().equalsIgnoreCase("Content-Type") || request.getMultiPartParams().isEmpty()) {
                headers.put(header.getName(), header.getValue());
            }
        }
        List<String> cookies = new ArrayList<>();
        request.getCookies().forEach(cookie -> cookies.add(cookie.getName() + "=" + cookie.getValue()));
        if (!cookies.isEmpty()) {
            headers.put("Cookie", String.join("; ", cookies));
        }
        List<String> form = new ArrayList<>();
        for (MultiPartSpecification part : request.getMultiPartParams()) {
            form.add(part.getControlName() + "=" + (part.hasFileName() && !(part.getContent() instanceof String) ? "@" + part.getFileName() : part.getContent())
                    + (part.getMimeType() == null ? "" : ";type=" + part.getMimeType()));
        }
        Object body = request.getBody();
        Curl.remember(request.getMethod(), request.getURI(), headers, body == null ? null : body instanceof String ? (String) body : "@" + body, form);
        Response answer;
        try {
            answer = context.next(request, response);
        } catch (Exception e) {
            // REST Assured throws checked exceptions without declaring them; their text can hold the address.
            throw new AssertionError("Request failed: " + e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + Env.mask(e.getMessage())));
        }
        Curl.answered(answer.getStatusCode(), answer.asString());
        return answer;
    }
}
