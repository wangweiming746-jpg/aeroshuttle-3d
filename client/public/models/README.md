# Standard Humanoid Athlete GLB Hot-Swap (`athlete_pro.glb`)

Place a rigged standard Humanoid / Mixamo badminton athlete model at:

```text
client/public/models/athlete_pro.glb
```

When present, `RealisticAthleteLoader` detects `/models/athlete_pro.glb` asynchronously on startup and automatically hot-swaps the procedural athlete inside **`REALISTIC`** mode while keeping **`ARCADE`** mode unchanged. If the file is missing, the app silently uses the upgraded realistic procedural athlete with zero console errors.

## Model Requirements

- **Format**: Binary glTF 2.0 (`.glb`), Y-up coordinate system.
- **Orientation**: Facing `+Z`.
- **Standing height**: `1.78–1.84 m` (approx. 7.5 head-to-body athletic build).
- **Ground contact**: Both shoe soles resting flush at `y = 0`.
- **Empty-handed**: Do **not** bake a racket into the mesh — the runtime dynamically attaches the player's currently equipped 3D racket from `ProRacketBuilder` onto the `RightHand` bone.
- **Original IP only**: Exclude all real-world commercial brand logos or trademarks.

## Supported Bone Names (Mixamo or Unprefixed Humanoid)

Both `mixamorig:` / `mixamorig_` prefixed names and plain unprefixed names are matched case-insensitively:

- **Core**: `Hips`, `Spine`, `Spine1`, `Spine2`, `Neck`, `Head`
- **Left Arm**: `LeftShoulder`, `LeftArm`, `LeftForeArm`, `LeftHand`
- **Right Arm**: `RightShoulder`, `RightArm`, `RightForeArm`, `RightHand`
- **Left Leg**: `LeftUpLeg`, `LeftLeg`, `LeftFoot`
- **Right Leg**: `RightUpLeg`, `RightLeg`, `RightFoot`

## Optional Material / Mesh Naming for Auto Team Kits

For automatic blue-black (player side) and red-black (opponent side) low-specular PBR jersey tinting:

- **Jersey**: name contains `Jersey`, `Shirt`, `Top`, `Torso`, or `Cloth`
- **Shorts**: name contains `Shorts` or `Pant`
- **Skin**: name contains `Skin`, `Head`, `Face`, `Body`, `Arm`, or `Leg`
- **Shoes**: name contains `Shoe`, `Sneaker`, or `Footwear`

All athlete materials automatically have Rim Light disabled and `emissiveIntensity = 0` inside `REALISTIC` mode to blend naturally under theater overhead spotlights. In `FIRST_PERSON` view, the entire local athlete hierarchy (including the mounted racket) is automatically hidden (`visible = false`).
