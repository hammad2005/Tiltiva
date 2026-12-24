/**
 * utils/errors.js — turn a Mongoose error into a message that's safe to show.
 * Our own schema messages ("Please provide a symbol") pass through; Mongoose's raw ones
 * (which name internal paths and can echo the input back) become the fallback.
 */
function friendly(error, fallback) {
  if (error?.name !== 'ValidationError') return fallback;
  const first = Object.values(error.errors)[0];
  return first && first.message && !/`|Cast to|Path /.test(first.message) ? first.message : fallback;
}

module.exports = { friendly };
