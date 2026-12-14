# File interoperability review

The earlier acceptance test checked whether ten downloads had content. Its STEP assertions looked for a file header and a part name. Those checks passed even when an independent CAD reader found no solids. A meaningful test follows the file into a second program and checks the result after saving again.

## Observations

The initial production build was 0bae8d0. The repair branch starts at 092a45b with the same format code. Tests used Linux, Chromium, synthetic project data, a name containing an accent, ampersand and apostrophe, and the browser download fallback. No third-party service received files.

| Route | Evidence | Limits |
| --- | --- | --- |
| STEP → Gmsh 4.15.2 using Open CASCADE → STEP → Gmsh | Original file had eight solid declarations and imported zero solids. The revised file imported eight, retained the expected spans and survived a second write and read with matching bounds and individual volumes. | Faceted outer surfaces only. No native FreeCAD, SolidWorks or Fusion session. Astraea has no STEP importer. |
| STL → Trimesh 5.2.5 | The printable STL loaded as one watertight mesh with consistent winding. Trimesh reported the whole-vehicle preview as non-watertight when merging shared vertices. The preview now warns about touching shells. | The two STL options use different units. No slicer, print or fit test. |
| Project → Astraea twice | Both passes preserved the original top-level values, including saved cases. Import assigns a local history identity. | One fixture. The project file and the complete archive have different history guarantees. |
| ORK and RKT → Astraea twice | All seven named components returned on each pass. ORK dropped a body-tube flag on read, now preserved. IDs, ordering and colors may change. RKT changed materials, offsets and cross-section as disclosed. Both exchanges lost saved run data. | Both reopened in Astraea. OpenRocket results below. RockSim itself was unavailable. |
| SVG, PNG, KML, RSE | Independent XML parsing for SVG, KML and RSE. Pillow verified PNG decoding metadata and file integrity. | No assertion about drawing accuracy, GIS placement or third-party simulator interpretation. ENG and RSE reader failures are recorded below. |
| All 11 Build options, plain and with evidence | Each ZIP passed CRC checks, contained its named payload and a readable JSON trace. Nine originally shared a suggested ZIP name. The updated suggestions were all distinct. The two ORK containers had matching inner XML. | No native OS save picker. Browser-assigned duplicate suffixes can still occur when repeating the same format. |

## Repeat the CAD check

Use the default NASA example on a fresh profile. In Build, download CAD model (STEP) as a plain file. Use a temporary Python environment with gmsh 4.15.2 and system libGLU. Supply the downloaded path in place of sample.step.

```sh
python scripts/check-step-roundtrip.py sample.step 8 --spans-mm 2970 512 512
```

The script opens the file, checks the expected count and dimensions, writes to a temporary directory, reopens the copy and compares measurements. It does not modify the input. Repeat with independently specified expectations when changing fixtures. This is an optional external check and is separate from the Vitest suite.

## Independent OpenRocket exchange

The official OpenRocket 24.12 Java library ran headlessly with the release JAR verified against its published SHA-256 digest. The fixture used a project name with Ø, an ampersand and an apostrophe.

- **ORK** initially loaded with invalid parameter and material warnings. The exported XML now declares the positioning convention, uses lowercase cross-section names and omits a bulk material where OpenRocket requires a surface material. The revised ORK opened and saved without warnings. OpenRocket also reopened its own output. Astraea initially displayed the apostrophe as literal `&#39;`. After the numeric reference fix, the OpenRocket save came back with the expected name and all seven named components. Original component fields matched by name apart from IDs and colors. Ordering changed and the importer added explicit recovery roles. Saved runs are outside this exchange.
- **RKT** was rejected by OpenRocket's general loader. Use ORK for this destination. Astraea accepting its own RKT does not demonstrate RockSim compatibility.
- **ENG and RSE** remain open interoperability failures. OpenRocket's RASP reader rejected the ENG header and its RockSim motor reader returned zero entries for the RSE file. Both previews now disclose those results.

To repeat the ORK check in an isolated environment with Java and JPype1 1.8.1, supply the verified official JAR, a synthetic download and a new destination.

```sh
python scripts/check-ork-roundtrip.py OpenRocket-24.12.jar sample.ork external.ork
```

Import external.ork through Astraea's file picker. Download a native project and compare the named components with the original project. The script checks OpenRocket's own read and save path. The return to Astraea is a separate browser check.

## Remaining coverage

Exercise independent authoring tools, third-party files from multiple versions, other supported fixtures, unit conventions, intentionally unsupported input, cancellation and interrupted saves. Check both directions wherever both products can read and write a format. Record the source and destination versions and compare named fields, units and omissions after each exchange. A successful ZIP download alone establishes none of those properties.
