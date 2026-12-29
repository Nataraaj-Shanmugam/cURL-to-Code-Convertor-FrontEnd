package support;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;

/** A private certificate authority from a .pem file, as the key store REST Assured asks for. */
public final class Certificates {
    private Certificates() {
    }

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
}
