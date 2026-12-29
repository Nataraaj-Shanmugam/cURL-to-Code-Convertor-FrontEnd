package support;

import io.restassured.RestAssured;
import io.restassured.builder.MultiPartSpecBuilder;
import io.restassured.builder.RequestSpecBuilder;
import io.restassured.filter.Filter;
import io.restassured.filter.FilterContext;
import io.restassured.http.Header;
import io.restassured.response.Response;
import io.restassured.specification.FilterableRequestSpecification;
import io.restassured.specification.FilterableResponseSpecification;
import io.restassured.specification.MultiPartSpecification;
import io.restassured.specification.RequestSpecification;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

/** Follows redirects as curl -L does. REST Assured itself would send the sign-in to another host, and wouldn't follow a POST. */
public final class RedirectFilter implements Filter {
    private final int most;

    public RedirectFilter(int most) {
        this.most = most;
    }

    @Override
    public Response filter(FilterableRequestSpecification request, FilterableResponseSpecification response, FilterContext context) {
        Response answer = context.next(request, response);
        String url = request.getURI();
        String method = request.getMethod();
        boolean cookies = true;
        boolean body = true;
        Map<String, String> headers = new LinkedHashMap<>();
        for (Header header : request.getHeaders()) {
            headers.put(header.getName(), header.getValue());
        }
        for (int hops = 0; ; hops++) {
            Redirect next = Redirect.of(answer.getStatusCode(), answer.getHeader("Location"), url, method);
            if (next == null) {
                return answer;
            }
            if (hops == most) {
                throw new IllegalStateException("more than " + most + " redirects");
            }
            url = next.url;
            method = next.method;
            cookies &= next.sameHost;
            body &= next.withBody;
            headers = next.headers(headers);
            RequestSpecification spec = next(request, cookies).urlEncodingEnabled(false).headers(headers);
            if (request.getProxySpecification() != null) {
                spec.proxy(request.getProxySpecification());
            }
            if (cookies) {
                spec.cookies(request.getCookies());
            }
            if (body && !request.getMultiPartParams().isEmpty()) {
                for (MultiPartSpecification part : request.getMultiPartParams()) {
                    MultiPartSpecBuilder copy = new MultiPartSpecBuilder(part.getContent()).controlName(part.getControlName());
                    if (part.hasFileName()) {
                        copy.fileName(part.getFileName());
                    }
                    if (part.getMimeType() != null) {
                        copy.mimeType(part.getMimeType());
                    }
                    if (part.getCharset() != null) {
                        copy.charset(part.getCharset());
                    }
                    spec.multiPart(copy.build());
                }
            } else if (body && !request.getFormParams().isEmpty()) {
                spec.formParams(request.getFormParams());
            } else if (body && request.getBody() instanceof byte[]) {
                spec.body((byte[]) request.getBody());
            } else if (body && request.getBody() != null) {
                spec.body((Object) request.getBody());
            }
            answer = spec.request(method, url);
        }
    }

    /** A request like the first one, its sign-in included on the same host, without the values it starts with. */
    private static RequestSpecification next(FilterableRequestSpecification first, boolean sameHost) {
        RequestSpecBuilder same = new RequestSpecBuilder().setConfig(first.getConfig());
        if (sameHost && first.getAuthenticationScheme() != null) {
            same.setAuth(first.getAuthenticationScheme());
        }
        FilterableRequestSpecification spec = (FilterableRequestSpecification) RestAssured.given().spec(same.build());
        // What RestAssured.requestSpecification adds is among the first request's own headers and cookies.
        spec.removeHeaders().removeCookies();
        new ArrayList<>(spec.getQueryParams().keySet()).forEach(spec::removeQueryParam);
        return sameHost ? spec : spec.auth().none();
    }
}
