/** Made-up certificates for the partner API, in the forms the READMEs of the generated projects ask for. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function makeCertificates(project, password) {
  const dir = join(project, "certs");
  if (existsSync(join(dir, "client.p12"))) return dir;
  mkdirSync(dir, { recursive: true });
  const run = (command, ...args) => execFileSync(command, args, { cwd: dir, stdio: "pipe" });
  const openssl = (...args) => run("openssl", ...args);
  const issue = (name, subject, extra, ...key) => {
    openssl(
      "req",
      "-newkey",
      "rsa:2048",
      "-keyout",
      `${name}.key`,
      ...key,
      "-out",
      `${name}.csr`,
      "-subj",
      subject
    );
    writeFileSync(join(dir, `${name}.ext`), extra);
    openssl(
      "x509",
      "-req",
      "-in",
      `${name}.csr`,
      "-CA",
      "ca.pem",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-days",
      "30",
      "-extfile",
      `${name}.ext`,
      "-out",
      `${name}.pem`
    );
  };
  openssl(
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-days",
    "30",
    "-subj",
    "/CN=Made-up authority",
    "-addext",
    "keyUsage=critical,keyCertSign,cRLSign"
  );
  issue(
    "server",
    "/CN=localhost",
    "subjectAltName=DNS:localhost\nauthorityKeyIdentifier=keyid\n",
    "-nodes"
  );
  issue(
    "client",
    "/CN=asha",
    "extendedKeyUsage=clientAuth\nauthorityKeyIdentifier=keyid\n",
    "-passout",
    `pass:${password}`
  );
  openssl(
    "pkcs12",
    "-export",
    "-in",
    "client.pem",
    "-inkey",
    "client.key",
    "-passin",
    `pass:${password}`,
    "-out",
    "client.p12",
    "-passout",
    `pass:${password}`
  );
  return dir;
}
