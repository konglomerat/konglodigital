import { expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { checkedParts, plateParts } from "./production-parts";
it("counts printable instances on the selected plate and separates different parts", () => {
  const zip = zipSync({
    "Metadata/slice_info.config": strToU8(
      '<config><plate><metadata key="index" value="1"/><object name="A"/></plate><plate><metadata key="index" value="2"/><object name="B"/><object name="B"/><object name="B" skipped="true"/><object name="C"/></plate></config>',
    ),
  });
  expect(plateParts(zip, 2, "Set")).toEqual([
    { name: "Set · B", quantity: 2 },
    { name: "Set · C", quantity: 1 },
  ]);
  expect(plateParts(zip, 1, "Deckel · PETG Matte")).toEqual([{ name: "Deckel", quantity: 1 }]);
  expect(plateParts(zip, 3, "Set")).toEqual([]);
  expect(
    checkedParts([
      { name: "A", quantity: 1 },
      { name: " a ", quantity: 2 },
    ]),
  ).toBeNull();
  expect(checkedParts([{ name: "A", quantity: 1.5 }])).toBeNull();
});
