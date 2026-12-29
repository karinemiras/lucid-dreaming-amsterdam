const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

test("form script fetches a token, blocks URL names, and submits a valid form", async () => {
  const source = fs.readFileSync(require("node:path").join(__dirname, "..", "contact.html"), "utf8");
  const script = [...source.matchAll(/<script>([\s\S]*?)<\/script>/g)].at(-1)[1];
  const elements = {};
  const element = id => elements[id] ||= {
    value: "", hidden: false, events: {},
    addEventListener(event, fn) { this.events[event] = fn; },
    setCustomValidity(message) { this.validationMessage = message; },
    reportValidity() {}
  };
  const name = element("name");
  const message = element("message");
  const form = element("form");
  form.elements = { namedItem: key => element(key) };
  let submitted = false;
  let requests = 0;
  const context = {
    window: { location: { search: "?type=workshop" }, addEventListener() {} },
    document: { getElementById: element, querySelector: () => form },
    URLSearchParams, Date, Math,
    setTimeout: callback => callback(),
    fetch: async path => {
      assert.equal(path, "/api/contact"); requests++;
      return { ok: true, json: async () => ({ token: "signed-token" }) };
    },
    HTMLFormElement: { prototype: { submit() { assert.equal(this, form); submitted = true; } } }
  };
  vm.runInNewContext(script, context);
  name.value = "https://share.google/spam";
  await form.events.submit({ preventDefault() {} });
  assert.equal(submitted, false);
  assert.match(name.validationMessage, /enter your name/);
  name.value = "María José";
  name.events.input();
  message.value = "Hello Karine, I am interested in the workshop.";
  await form.events.submit({ preventDefault() {} });
  assert.equal(requests, 1);
  assert.equal(element("form-token").value, "signed-token");
  assert.equal(element("inquiry-type").value, "workshop");
  assert.equal(submitted, true);
});
