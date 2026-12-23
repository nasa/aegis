// @vitest-environment node
import signInRedirect from "../../../../docker/nginx/root/etc/nginx/rd.js";

it("encodes the full request URL so its query string survives as a single rd parameter", () => {
  const encoded = signInRedirect.encode_rd({
    variables: {
      scheme: "https",
      http_host: "aegis.fit.nasa.gov",
      request_uri: "/mission/5?tab=evas&eva=2",
    },
  });

  expect(encoded).toBe("https%3A%2F%2Faegis.fit.nasa.gov%2Fmission%2F5%3Ftab%3Devas%26eva%3D2");
});
