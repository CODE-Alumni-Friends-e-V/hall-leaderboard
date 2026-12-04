import { describe, expect, it } from "vitest";
import { defaultDisplayName, firstNameFrom, NAME_MAX, normalizeDisplayName, publicNames } from "./names";

describe("normalizeDisplayName", () => {
  it("accepts names from any script with the usual punctuation", () => {
    for (const ok of ["Zoë", "Anna-Lena K.", "José", "O'Brien", "Lê Văn Thành", "Ærø", "Мария", "李雷"]) {
      expect(normalizeDisplayName(ok), ok).toBe(ok);
    }
  });

  it("rejects emoji, digits, symbols and control-only names", () => {
    for (const bad of ["🔥🔥🔥", "Anna 🔥", "R2D2", "a@b", "<script>", "", "   ", "​​"]) {
      expect(normalizeDisplayName(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it("strips format characters so they can neither hide nor pad", () => {
    expect(normalizeDisplayName("An​na")).toBe("Anna");
    expect(normalizeDisplayName("‮Anna‬")).toBe("Anna");
    expect(normalizeDisplayName("A‍")).toBeNull(); // one grapheme after stripping
  });

  it("folds compatibility forms and collapses whitespace", () => {
    expect(normalizeDisplayName("Ａnna")).toBe("Anna"); // fullwidth A
    expect(normalizeDisplayName("  Anna   Lena ")).toBe("Anna Lena");
  });

  it("counts graphemes, not code units", () => {
    const twentyFour = "Zoë".repeat(8); // 24 graphemes, more code units
    expect(normalizeDisplayName(twentyFour)).toBe(twentyFour.normalize("NFKC"));
    expect(normalizeDisplayName("Z".repeat(NAME_MAX + 1))).toBeNull();
    expect(normalizeDisplayName("Z")).toBeNull();
  });
});

describe("defaultDisplayName", () => {
  it("composes 'Given F.' and falls back sensibly", () => {
    expect(defaultDisplayName("Anna", "Kowalski")).toBe("Anna K.");
    expect(defaultDisplayName("Anna", null)).toBe("Anna");
    expect(defaultDisplayName("Anna", "🔥")).toBe("Anna");
    expect(defaultDisplayName("Anna", "K")).toBe("Anna K.");
    expect(defaultDisplayName("Anna", "\u200bkowalski")).toBe("Anna k.");
    expect(defaultDisplayName(null, "Kowalski")).toBe("New Member");
    expect(defaultDisplayName("  ", "K")).toBe("New Member");
    expect(defaultDisplayName("🔥", "K")).toBe("New Member");
  });

  it("cuts an over-long given name instead of refusing it", () => {
    const long = "Maximiliana".repeat(4);
    const name = defaultDisplayName(long, "Berg");
    expect(name.length).toBeLessThanOrEqual(NAME_MAX);
    expect(name.startsWith("Maximiliana")).toBe(true);
  });
});

describe("combining marks", () => {
  it("refuses stacked marks that spill over the wall but keeps scripts that stack a few", () => {
    expect(normalizeDisplayName(`A${"̀".repeat(8)}nna`)).toBeNull();
    expect(normalizeDisplayName(`Z${"́̂̃̄̅".repeat(2)}oe`)).toBeNull();
    for (const ok of ["नमस्ते", "Việt Anh", "Ærø", "Zoë"]) expect(normalizeDisplayName(ok), ok).toBe(ok.normalize("NFKC"));
  });
});

describe("publicNames", () => {
  const shown = (...names: (string | null)[]) => [...publicNames(names.map((name, i) => [i, name, null] as const)).values()];

  it("keeps only the first name", () => {
    expect(shown("Anna Kowalski", "Ben K.", "Mira Katharina Schulz", "Sam")).toEqual(["Anna", "Ben", "Mira", "Sam"]);
  });

  it("adds the last-name initial only where a first name is shared", () => {
    expect(shown("Max Schulz", "Max Weber", "Ada Lovelace")).toEqual(["Max S.", "Max W.", "Ada"]);
    expect(shown("Max Schulz", "max weber")).toEqual(["Max S.", "max W."]);
    expect(shown("Anna K.", "Anna Kowalski")).toEqual(["Anna K.", "Anna K."]);
  });

  it("leaves a shared first name alone when there is no usable last name", () => {
    expect(shown("Max", "Max Weber")).toEqual(["Max", "Max W."]);
    expect(shown("Max 🏃", "Max")).toEqual(["Max", "Max"]);
  });

  it("splits on a dot between letters, as a handle would", () => {
    expect(shown("Anna.Kowalski", "Max")).toEqual(["Anna", "Max"]);
    expect(shown("Max.Schulz", "Max Weber")).toEqual(["Max S.", "Max W."]);
    expect(shown("J. R.", "Anna K.")).toEqual(["J.", "Anna"]);
    expect(shown("प्रिया.Sharma", "Anna..Kowalski")).toEqual(["प्रिया", "Anna"]);
    expect(shown("Anna-.Kowalski", "Anna Schulz")).toEqual(["Anna K.", "Anna S."]);
  });

  it("counts look-alike first names as shared", () => {
    expect(shown("İsmail Kaya", "Ismail Demir")).toEqual(["İsmail K.", "Ismail D."]);
    expect(shown("Léa Hoffmann", "Lea Brandt")).toEqual(["Léa H.", "Lea B."]);
    expect(shown("Max.", "Max Weber")).toEqual(["Max.", "Max W."]);
    // Marks that make a different name are kept apart.
    expect(shown("राम Kumar", "रमा Singh", "ガク Sato", "カク Ito")).toEqual(["राम", "रमा", "ガク", "カク"]);
  });

  it("takes one letter of the last name, skipping suffixes", () => {
    expect(shown("Max ßchulz", "Max Weber")).toEqual(["Max S.", "Max W."]);
    expect(shown("Max Weber Jr.", "Max Schulz II")).toEqual(["Max W.", "Max S."]);
    expect(shown("Max ŉoo", "Max Weber")).toEqual(["Max", "Max W."]);
  });

  it("uses the stored first name, wherever it sits in the display name", () => {
    const stored = (...people: [string, string | null][]) =>
      [...publicNames(people.map(([name, first], i) => [i, name, first] as const)).values()];
    expect(stored(["Kim Min-jun", "Min-jun"], ["Nguyễn Văn An", "An"])).toEqual(["Min-jun", "An"]);
    // Shared: the initial comes from the family name, before or after the first name.
    expect(stored(["Kim Min-jun", "Min-jun"], ["Min-jun Park", "Min-jun"])).toEqual(["Min-jun K.", "Min-jun P."]);
    expect(stored(["Anna Lena Schulz", "Anna Lena"], ["Anna Lena Weber", null])).toEqual(["Anna Lena", "Anna"]);
    // A nickname the display name does not contain, and no stored name at all.
    expect(stored(["Max Schulz", "Maxi"], ["Maxi Weber", null])).toEqual(["Maxi S.", "Maxi W."]);
    expect(stored(["Sam", "Sam"], ["Sam", "Sam"])).toEqual(["Sam", "Sam"]);
    // A middle name used as the first name: the initial is still the family name's.
    expect(stored(["Anna Maria Kowalski", "Maria"], ["Maria Schulz", null])).toEqual(["Maria K.", "Maria S."]);
    // Hyphens do not hide where the first name sits.
    expect(stored(["Kim Minjun", "Min-jun"], ["Park Minjun", "Min-jun"])).toEqual(["Min-jun K.", "Min-jun P."]);
  });

  it("takes a provider's given name as the first name only when it cannot hold the family name", () => {
    expect(firstNameFrom("Anna")).toBe("Anna");
    expect(firstNameFrom("明", "王")).toBe("明");
    expect(firstNameFrom("Anna Lena", "Schulz")).toBe("Anna Lena");
    // The whole name in the given-name field: no family name known, or the family name inside it.
    expect(firstNameFrom("Anna Kowalski")).toBeNull();
    expect(firstNameFrom("Anna Kowalski", "Kowalski")).toBeNull();
    expect(firstNameFrom("  ")).toBeNull();
  });

  it("strips format characters and keeps null names null", () => {
    expect(shown("An\u200bna Ko\u202ewalski", null)).toEqual(["Anna", null]);
  });

  it("never returns anything of the last name but its initial", () => {
    const names = shown("Max Schulz", "Max Weber", "Lea Hoffmann", "Nadia Okafor");
    for (const surname of ["Schulz", "Weber", "Hoffmann", "Okafor", "chulz", "eber"]) {
      expect(names.join(" ")).not.toContain(surname);
    }
  });
});
