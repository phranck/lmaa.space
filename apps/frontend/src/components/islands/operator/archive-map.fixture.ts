import { PbfWriter } from "pbf";

// Synthetic OpenMapTiles layers. One horizontal road 128px below the tile's top.
export function streetTile(name = "Marktstraße") {
  const tile = new PbfWriter();
  for (const layer of ["transportation", "transportation_name"]) {
    tile.writeMessage(
      3,
      (_, writer) => {
        writer.writeVarintField(15, 2);
        writer.writeStringField(1, layer);
        writer.writeStringField(3, "class");
        writer.writeStringField(3, "name");
        for (const value of ["minor", name]) {
          writer.writeMessage(4, (text, entry) => entry.writeStringField(1, text), value);
        }
        writer.writeMessage(
          2,
          (_, feature) => {
            feature.writePackedVarint(2, [0, 0, 1, 1]);
            feature.writeVarintField(3, 2);
            feature.writePackedVarint(4, [9, 0, 2048, 10, 8192, 0]);
          },
          null,
        );
      },
      null,
    );
  }
  return new Uint8Array(tile.finish());
}
