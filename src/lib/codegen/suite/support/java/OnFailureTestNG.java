package support;

import org.testng.IInvokedMethod;
import org.testng.IInvokedMethodListener;
import org.testng.ITestResult;

/** Hides secrets in every failure message and ends it with the cURL command that repeats the request. */
public final class OnFailure implements IInvokedMethodListener {
    @Override
    public void beforeInvocation(IInvokedMethod method, ITestResult result) {
        if (method.isTestMethod()) {
            Curl.forget();
        }
    }

    @Override
    public void afterInvocation(IInvokedMethod method, ITestResult result) {
        if (result.getThrowable() != null) {
            result.setThrowable(Failure.of(result.getThrowable()));
        }
    }
}
