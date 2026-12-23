/** Returns the full URL of the request, percent-encoded for use as the sign-in `rd` parameter. */
function encode_rd(request) {
  return encodeURIComponent(
    request.variables.scheme + "://" + request.variables.http_host + request.variables.request_uri
  );
}

export default { encode_rd };
