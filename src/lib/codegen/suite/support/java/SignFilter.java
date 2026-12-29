package support;

import io.restassured.filter.OrderedFilter;
import io.restassured.filter.FilterContext;
import io.restassured.http.Header;
import io.restassured.response.Response;
import io.restassured.specification.FilterableRequestSpecification;
import io.restassured.specification.FilterableResponseSpecification;
import java.net.URI;
import java.util.LinkedHashMap;
import java.util.Map;

/** Passes the finished request through Custom.sign before it is sent. */
public final class SignFilter implements OrderedFilter {
    @Override
    public Response filter(FilterableRequestSpecification request, FilterableResponseSpecification response, FilterContext context) {
        Map<String, String> headers = new LinkedHashMap<>();
        for (Header header : request.getHeaders()) {
            headers.put(header.getName(), header.getValue());
        }
        URI uri = URI.create(request.getURI());
        String path = uri.getRawPath() + (uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery());
        String body = request.getBody() instanceof String ? request.getBody() : "";
        Custom.Signed signed = Custom.sign(request.getMethod(), path, headers, body);
        signed.headers.forEach(request::replaceHeader);
        if (!body.isEmpty() && !body.equals(signed.body)) {
            request.body(signed.body);
        }
        return context.next(request, response);
    }

    /** Before CurlFilter, which shows the request as it was sent. */
    @Override
    public int getOrder() {
        return 0;
    }
}
