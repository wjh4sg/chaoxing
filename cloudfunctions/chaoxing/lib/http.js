const https = require('https');
const { URL } = require('url');

function requestJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const timeout = options.timeout || 15000;
    const maxRedirects = options.maxRedirects || 5;
    const followRedirects = options.followRedirects !== false;

    console.log(`[http] ====== REQUEST ======`);
    console.log(`[http] ${options.method || 'GET'} ${url}`);
    console.log(`[http] body 长度:`, options.body ? options.body.length : 0);
    if (options.body) {
      console.log(`[http] body 前100字:`, String(options.body).slice(0, 100));
    }

    function doRequest(currentUrl, redirectCount) {
      const parsed = new URL(currentUrl);
      const requestOptions = {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: options.method || 'GET',
        headers: options.headers || {},
      };

      const req = https.request(requestOptions, (response) => {
        // 处理重定向
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          if (!followRedirects) {
            const chunks = [];
            response.on('data', (chunk) => chunks.push(chunk));
            response.on('end', () => {
              const body = Buffer.concat(chunks).toString('utf8');
              resolve({
                statusCode: response.statusCode,
                headers: response.headers,
                body,
              });
            });
            return;
          }

          if (redirectCount >= maxRedirects) {
            return reject(new Error(`Too many redirects (max ${maxRedirects})`));
          }
          let nextUrl = response.headers.location;
          if (!nextUrl.startsWith('http')) {
            nextUrl = `${parsed.protocol}//${parsed.hostname}${nextUrl}`;
          }
          return doRequest(nextUrl, redirectCount + 1);
        }

        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          
          // 详细日志
          console.log(`[http] ====== RESPONSE ======`);
          console.log(`[http] statusCode: ${response.statusCode}`);
          console.log(`[http] body 长度: ${body.length}`);
          console.log(`[http] content-type:`, response.headers['content-type'] || '(无)');
          
          // 只打印前500字符，避免日志过长
          const preview = body.slice(0, 500);
          console.log(`[http] body 前500字:\n${preview}`);

          resolve({
            statusCode: response.statusCode,
            headers: response.headers,
            body,
          });
        });
      });

      req.setTimeout(timeout, () => {
        req.destroy();
        reject(new Error(`Request timed out after ${timeout}ms`));
      });

      req.on('error', (err) => {
        console.error(`[http] 网络错误:`, err.message);
        reject(err);
      });

      if (options.body) {
        req.write(options.body);
      }

      req.end();
    }

    doRequest(url, 0);
  });
}

module.exports = {
  requestJson,
};
