function parseSetCookie(setCookieHeaders = []) {
  return setCookieHeaders.map((header) => {
    const parts = String(header).split(';').map((item) => item.trim());
    const [name, ...valueParts] = parts.shift().split('=');
    const value = valueParts.join('=');
    const domainAttr = parts.find((item) => item.toLowerCase().startsWith('domain='));
    const pathAttr = parts.find((item) => item.toLowerCase().startsWith('path='));

    return {
      name,
      value,
      domain: domainAttr ? domainAttr.split('=').slice(1).join('=') : '',
      path: pathAttr ? pathAttr.split('=').slice(1).join('=') : '/',
    };
  });
}

function buildCookieHeader(cookieJar = []) {
  return cookieJar
    .filter((cookie) => cookie && cookie.name)
    .map((cookie) => `${cookie.name}=${cookie.value}`)
    .join('; ');
}

module.exports = {
  parseSetCookie,
  buildCookieHeader,
};
