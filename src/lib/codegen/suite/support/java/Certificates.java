package support;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
//@if clientCertificate
import java.security.cert.X509Certificate;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import org.apache.http.conn.ssl.SSLSocketFactory;
//@end

/** Certificates from files, in the forms REST Assured asks for. */
public final class Certificates {
    private Certificates() {
    }

    /** A private certificate authority from a .pem file. */
    public static KeyStore authority(String pem) {
        try (InputStream in = Files.newInputStream(Paths.get(pem))) {
            KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
            store.load(null, null);
            int n = 0;
            for (Certificate one : CertificateFactory.getInstance("X.509").generateCertificates(in)) {
                store.setCertificateEntry("ca" + n++, one);
            }
            return store;
        } catch (Exception e) {
            throw new IllegalStateException("Could not read the certificate authority " + pem + ": " + e.getMessage());
        }
    }
    //@if clientCertificate

    /** Connections that show the client certificate of a .p12 file; {@code insecure} accepts any server (curl -k). */
    @SuppressWarnings("deprecation")
    public static SSLSocketFactory client(String p12, String password, String authority, boolean insecure) {
        try (InputStream in = Files.newInputStream(Paths.get(p12))) {
            KeyStore store = KeyStore.getInstance("PKCS12");
            store.load(in, password.toCharArray());
            KeyManagerFactory keys = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            keys.init(store, password.toCharArray());
            TrustManagerFactory trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
            trust.init(authority == null ? null : authority(authority));
            SSLContext context = SSLContext.getInstance("TLS");
            context.init(keys.getKeyManagers(), insecure ? new TrustManager[] {new AnyServer()} : trust.getTrustManagers(), null);
            return new SSLSocketFactory(context, insecure ? SSLSocketFactory.ALLOW_ALL_HOSTNAME_VERIFIER : SSLSocketFactory.BROWSER_COMPATIBLE_HOSTNAME_VERIFIER);
        } catch (Exception e) {
            throw new IllegalStateException("Could not read the client certificate " + p12 + ": " + e.getMessage());
        }
    }

    private static final class AnyServer implements X509TrustManager {
        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) {
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) {
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }
    //@end
}
