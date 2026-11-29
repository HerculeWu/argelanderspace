/**
 * The cite key → folder name mapping of the argument library (ADR 0017): identity for every key a Work really gets
 * (bibcodes with `&` `+` `.`, family+year keys with Unicode letters), `%XX` for what is unsafe on Linux, macOS or
 * Windows, injective, and inverted only for names the encoder would write.
 */

import { describe, expect, it } from "vitest";
import {
  decodeFolderName,
  encodeCiteKeyForFolder,
  MAX_FOLDER_NAME_BYTES,
  UnsafeCiteKeyError,
} from "../src/argument-library/folder-name.js";

describe("encodeCiteKeyForFolder", () => {
  it("is the identity for bibcodes, including & + and inner dots", () => {
    for (const key of [
      "2010MNRAS.401..105K",
      "2003A&A...400..903K",
      "2019A&A...623A.110B",
      "1998ApJ...500..525S",
      "2020arXiv200800000W",
      "2021ApJ...908L..30+",
      "lee2024",
      "Lee2024b",
      "a_b-c",
    ]) {
      expect(encodeCiteKeyForFolder(key)).toBe(key);
    }
  });

  it("keeps Unicode letters and digits of an NFC key", () => {
    for (const key of [
      "Küpper2010",
      "Müller2019",
      "Łukasiewicz2001",
      "王2020",
      "Ёлкин2015",
      "İnönü1999",
    ]) {
      expect(key.normalize("NFC")).toBe(key);
      expect(encodeCiteKeyForFolder(key)).toBe(key);
    }
  });

  it("escapes a decomposed (non-NFC) key's non-ASCII characters", () => {
    const nfd = "Küpper2010";
    expect(encodeCiteKeyForFolder(nfd)).toBe("Ku%CC%88pper2010");
    expect(decodeFolderName("Ku%CC%88pper2010")).toBe(nfd);
  });

  it("escapes what is unsafe: separators, Windows-illegal characters, space, percent, edge dots", () => {
    expect(encodeCiteKeyForFolder("a/b")).toBe("a%2Fb");
    expect(encodeCiteKeyForFolder("a\\b")).toBe("a%5Cb");
    expect(encodeCiteKeyForFolder('a:b*c?d"e<f>g|h')).toBe("a%3Ab%2Ac%3Fd%22e%3Cf%3Eg%7Ch");
    expect(encodeCiteKeyForFolder("a b")).toBe("a%20b");
    expect(encodeCiteKeyForFolder("100%")).toBe("100%25");
    expect(encodeCiteKeyForFolder(".hidden")).toBe("%2Ehidden");
    expect(encodeCiteKeyForFolder("..")).toBe("%2E%2E");
    expect(encodeCiteKeyForFolder("2003X..1234.")).toBe("2003X..1234%2E");
    expect(encodeCiteKeyForFolder("tab\tnew\nline")).toBe("tab%09new%0Aline");
  });

  it("escapes the first character of a name Windows reserves", () => {
    expect(encodeCiteKeyForFolder("CON")).toBe("%43ON");
    expect(encodeCiteKeyForFolder("nul")).toBe("%6Eul");
    expect(encodeCiteKeyForFolder("COM1")).toBe("%43OM1");
    expect(encodeCiteKeyForFolder("lpt9.txt")).toBe("%6Cpt9.txt");
    expect(encodeCiteKeyForFolder("Con2020")).toBe("Con2020"); // only the bare name is reserved
    expect(decodeFolderName("%43ON")).toBe("CON");
  });

  it("refuses keys that cannot be a folder at all", () => {
    expect(() => encodeCiteKeyForFolder("")).toThrow(UnsafeCiteKeyError);
    expect(() => encodeCiteKeyForFolder("a\ud800b")).toThrow(/Unicode/);
    expect(() => encodeCiteKeyForFolder("x".repeat(MAX_FOLDER_NAME_BYTES + 1))).toThrow(/too long/);
    expect(encodeCiteKeyForFolder("x".repeat(MAX_FOLDER_NAME_BYTES))).toHaveLength(
      MAX_FOLDER_NAME_BYTES
    );
    // the length is of the encoded name: 70 escaped bytes of three chars each is 210
    expect(() => encodeCiteKeyForFolder(" ".repeat(70))).toThrow(/too long/);
  });

  it("refuses the names the library keeps for itself", () => {
    expect(() => encodeCiteKeyForFolder("shorts")).toThrow(/collides/);
    expect(() => encodeCiteKeyForFolder("Writing")).toThrow(/collides/);
    expect(() => encodeCiteKeyForFolder("library.json")).toThrow(/collides/);
    expect(encodeCiteKeyForFolder("shorts2020")).toBe("shorts2020");
  });
});

describe("decodeFolderName", () => {
  it("inverts the encoder over a spread of keys", () => {
    const keys = [
      "2010MNRAS.401..105K",
      "A&A+x",
      "Küpper2010",
      "王2020",
      "a b/c",
      "..",
      ".x.",
      "CON",
      "100%",
      "emoji😀2020",
      "Küpper",
      "%41",
      "tab\t",
      "x​",
    ];
    for (const key of keys) {
      const name = encodeCiteKeyForFolder(key);
      expect(decodeFolderName(name)).toBe(key);
    }
  });

  it("is injective: different keys never share a folder", () => {
    const keys = ["a%41", "aA", "a A", "a%2541", "A.", "A%2E", ".A", "%2EA", "Kü", "Kü"];
    const names = keys.map((k) => encodeCiteKeyForFolder(k));
    expect(new Set(names).size).toBe(keys.length);
  });

  it("only accepts canonical names", () => {
    expect(decodeFolderName("")).toBeNull();
    expect(decodeFolderName("%41")).toBeNull(); // would be written as `A`
    expect(decodeFolderName("a%2fb")).toBeNull(); // lower-case hex
    expect(decodeFolderName("a%2")).toBeNull();
    expect(decodeFolderName("a%ZZ")).toBeNull();
    expect(decodeFolderName("%FF")).toBeNull(); // not UTF-8
    expect(decodeFolderName("a b")).toBeNull(); // a space is always escaped
    expect(decodeFolderName(".hidden")).toBeNull();
    expect(decodeFolderName("shorts")).toBeNull();
    expect(decodeFolderName("library.json")).toBeNull();
  });

  it("reads a name listed in decomposed Unicode (older macOS volumes) as its NFC key", () => {
    expect(decodeFolderName("Küpper2010")).toBe("Küpper2010");
  });
});
