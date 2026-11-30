// Windows VMP signatures must cover the final executable.
exports.default = ctx => {
  if (ctx.electronPlatformName === 'win32' && process.env.DOT_SKIP_VMP !== '1') require('./after-pack').signVmp(ctx);
};
