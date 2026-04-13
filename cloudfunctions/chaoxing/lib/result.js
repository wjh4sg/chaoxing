function ok(data, message = 'ok') {
  return {
    success: true,
    code: 'OK',
    message,
    data,
  };
}

function fail(code, message, data = null) {
  return {
    success: false,
    code,
    message,
    data,
  };
}

module.exports = {
  ok,
  fail,
};
