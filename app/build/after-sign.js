// Windows VMP signatures must cover the final executable.
exports.default = ctx => {
  if (ctx.electronPlatformName === 'win32' && (process.env.EPOCH_VMP ?? process.env.DOT_VMP) === '1') require('./after-pack').signVmp(ctx);
};
