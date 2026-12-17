import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { evaluateMathExpression, SafeMathError } from "../shared/safe-math.ts";

describe("shared: safe math", () => {
  it("evaluates basic arithmetic with precedence", () => {
    assert.equal(evaluateMathExpression("2 + 3 * 4"), 14);
    assert.equal(evaluateMathExpression("(2 + 3) * 4"), 20);
    assert.equal(evaluateMathExpression("10 / 2"), 5);
    assert.equal(evaluateMathExpression("10 - 3"), 7);
    assert.equal(evaluateMathExpression("2.5 * 2"), 5);
  });

  it("handles unary signs and decimals", () => {
    assert.equal(evaluateMathExpression("-3 + 5"), 2);
    assert.equal(evaluateMathExpression("+3"), 3);
    assert.equal(evaluateMathExpression("0.1 + 0.2"), 0.30000000000000004);
    assert.equal(evaluateMathExpression(".5 * 2"), 1);
  });

  it("supports parentheses nesting", () => {
    assert.equal(evaluateMathExpression("((2 + 3) * (4 - 1))"), 15);
  });

  it("supports whitelisted functions and constants", () => {
    assert.equal(evaluateMathExpression("sqrt(16)"), 4);
    assert.equal(evaluateMathExpression("abs(-5)"), 5);
    assert.equal(evaluateMathExpression("pow(2, 3)"), 8);
    assert.equal(evaluateMathExpression("min(1, 2, 3)"), 1);
    assert.equal(evaluateMathExpression("max(1, 2, 3)"), 3);
    assert.equal(evaluateMathExpression("pi"), Math.PI);
    assert.equal(evaluateMathExpression("2 * pi"), 2 * Math.PI);
    assert.equal(evaluateMathExpression("round(2.6)"), 3);
    assert.equal(evaluateMathExpression("floor(2.9)"), 2);
    assert.equal(evaluateMathExpression("ceil(2.1)"), 3);
  });

  it("rejects division by zero", () => {
    assert.throws(() => evaluateMathExpression("1 / 0"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("1 / (2 - 2)"), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects arbitrary JavaScript", () => {
    assert.throws(() => evaluateMathExpression("process.exit()"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("globalThis.process"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("constructor.constructor('return 1')()"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("({}).toString()"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("Function('return 1')()"), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects unknown functions and identifiers", () => {
    assert.throws(() => evaluateMathExpression("foo(1)"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("bar"), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects invalid syntax", () => {
    assert.throws(() => evaluateMathExpression(""), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("2 +"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("(2 + 3"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("2 3"), (e: unknown) => e instanceof SafeMathError);
    assert.throws(() => evaluateMathExpression("2 + * 3"), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects too long input", () => {
    const long = "1+".repeat(600);
    assert.throws(() => evaluateMathExpression(long), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects too deep nesting", () => {
    const deep = "(".repeat(100) + "1" + ")".repeat(100);
    assert.throws(() => evaluateMathExpression(deep), (e: unknown) => e instanceof SafeMathError);
  });

  it("rejects non-finite results", () => {
    assert.throws(() => evaluateMathExpression("1e309"), (e: unknown) => e instanceof SafeMathError);
  });
});
