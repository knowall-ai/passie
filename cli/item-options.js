// A misspelt override must never silently retain a previous count or deadline.
function itemOptions(options, required, optional = []) {
  if (
    !options ||
    typeof options !== "object" ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(options)) ||
    !required.every((key) => Object.hasOwn(options, key)) ||
    Reflect.ownKeys(options).some(
      (key) => !required.includes(key) && !optional.includes(key),
    )
  )
    throw Error();
  return options;
}

module.exports = { itemOptions };
