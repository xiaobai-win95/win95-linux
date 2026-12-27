package desktop

import (
	"path/filepath"
	"testing"
	"time"

	"win95linux/internal/ui"
)

func TestBWWorldGeneration(t *testing.T) {
	w := newBWWorld(2026)
	counts := map[bwBlock]int{}
	for x := 0; x < w.W; x++ {
		if w.Heights[x] < 20 || w.Heights[x] >= w.H-2 {
			t.Fatalf("column %d height %d out of range", x, w.Heights[x])
		}
		for y := 0; y < w.H; y++ {
			b := w.At(x, y)
			counts[b]++
			if b < bwAir || b > bwBedrock {
				t.Fatalf("invalid block %d at %d,%d", b, x, y)
			}
		}
		if w.At(x, w.H-1) != bwBedrock {
			t.Fatalf("column %d bottom is not bedrock", x)
		}
	}
	for _, b := range []bwBlock{bwGrass, bwDirt, bwStone, bwWood, bwLeaves, bwCoal} {
		if counts[b] == 0 {
			t.Fatalf("generated world is missing %s", bwNames[b])
		}
	}
}

func TestBWRLE(t *testing.T) {
	w := newBWWorld(7)
	data := w.rle()
	got, err := bwDecodeRLE(data, len(w.Tiles))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != len(w.Tiles) {
		t.Fatalf("decoded %d tiles, want %d", len(got), len(w.Tiles))
	}
	for i := range got {
		if got[i] != w.Tiles[i] {
			t.Fatalf("tile %d = %d, want %d", i, got[i], w.Tiles[i])
		}
	}
}

func TestBWBreakBlockAddsItem(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(t.TempDir(), "save.json")
	x := int(a.px / bwTile)
	y := a.world.columnTop(x)
	b := a.world.At(x, y)
	if b != bwGrass && b != bwSand {
		t.Fatalf("spawn column top is %s", bwNames[b])
	}
	before := a.hotbarCount(bwDirt)
	if !a.breakBlock(x, y) {
		t.Fatal("breakBlock returned false")
	}
	if a.world.At(x, y) != bwAir {
		t.Fatal("block was not removed")
	}
	if b == bwGrass && a.hotbarCount(bwDirt) != before+1 {
		t.Fatalf("dirt count = %d, want %d", a.hotbarCount(bwDirt), before+1)
	}
	if !a.dirty {
		t.Fatal("world should be marked dirty")
	}
}

func (a *BlockWorldApp) hotbarCount(b bwBlock) int {
	n := 0
	for _, s := range a.hotbar {
		if s.Block == b {
			n += s.Count
		}
	}
	return n
}

func TestBWPlaceBlock(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(t.TempDir(), "save.json")
	a.sel = 1
	start := a.hotbar[1].Count
	if start == 0 || a.hotbar[1].Block != bwDirt {
		t.Fatalf("slot 1 = %+v, want dirt", a.hotbar[1])
	}
	px := int(a.px / bwTile)
	py := int(a.py / bwTile)
	found := false
	var tx, ty int
	for dy := -4; dy <= 4 && !found; dy++ {
		for dx := -4; dx <= 4 && !found; dx++ {
			x, y := px+dx, py+dy
			if a.world.At(x, y) != bwAir || !a.withinReach(x, y) || a.blockHitsPlayer(x, y) {
				continue
			}
			if a.world.At(x-1, y) == bwAir && a.world.At(x+1, y) == bwAir &&
				a.world.At(x, y-1) == bwAir && a.world.At(x, y+1) == bwAir {
				continue
			}
			tx, ty, found = x, y, true
		}
	}
	if !found {
		t.Skip("no suitable placement tile near spawn")
	}
	a.placeBlock(tx, ty)
	if a.world.At(tx, ty) != bwDirt {
		t.Fatalf("tile %d,%d = %s, want dirt", tx, ty, bwNames[a.world.At(tx, ty)])
	}
	if a.hotbar[1].Count != start-1 {
		t.Fatalf("count = %d, want %d", a.hotbar[1].Count, start-1)
	}
}

func TestBWSaveLoadRoundTrip(t *testing.T) {
	dir := t.TempDir()
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(dir, "world.json")
	x := int(a.px / bwTile)
	y := a.world.columnTop(x)
	a.breakBlock(x, y)
	a.px += 32
	a.phase = 0.42
	a.sel = 4
	if err := a.writeSave(); err != nil {
		t.Fatal(err)
	}
	b := NewBlockWorldApp(nil)
	b.savePath = a.savePath
	b.loadWorld(false)
	if b.world == nil || b.world.Seed != a.world.Seed {
		t.Fatal("seed was not restored")
	}
	if b.world.At(x, y) != bwAir {
		t.Fatal("modified tile was not restored")
	}
	if b.px != a.px {
		t.Fatalf("player x = %v, want %v", b.px, a.px)
	}
	if b.sel != a.sel {
		t.Fatalf("selected slot = %d, want %d", b.sel, a.sel)
	}
	if b.hotbarCount(bwDirt) != a.hotbarCount(bwDirt) {
		t.Fatal("hotbar was not restored")
	}
	if !b.withinReach(int(b.px/bwTile), int(b.py/bwTile)) {
		t.Fatal("restored player is outside the map")
	}
}

func TestBWUnbreakableBedrock(t *testing.T) {
	a := NewBlockWorldApp(nil)
	if a.breakBlock(1, a.world.H-1) {
		t.Fatal("bedrock should not break")
	}
	if a.world.At(1, a.world.H-1) != bwBedrock {
		t.Fatal("bedrock was removed")
	}
}

func TestBWPhysicsLandsAndJumps(t *testing.T) {
	a := NewBlockWorldApp(nil)
	d := &Desktop{}
	x := int(a.px / bwTile)
	top := a.world.columnTop(x)
	a.py = float64((top-6)*bwTile) - bwPH
	a.onGround = false
	now := time.Now()
	for i := 0; i < 150; i++ {
		a.Animate(d, nil, now.Add(time.Duration(i+1)*40*time.Millisecond))
	}
	if !a.onGround {
		t.Fatalf("player did not land (y=%v)", a.py)
	}
	landed := a.py
	a.jump()
	if a.vy >= 0 {
		t.Fatalf("jump velocity = %v, want negative", a.vy)
	}
	for i := 0; i < 5; i++ {
		a.Animate(d, nil, now.Add(time.Duration(260+i*40)*time.Millisecond))
	}
	if a.py >= landed {
		t.Fatalf("player did not rise after jump (y=%v, landed=%v)", a.py, landed)
	}
}

func TestBWMiningProgressBreaksBlock(t *testing.T) {
	a := NewBlockWorldApp(nil)
	x := int(a.px / bwTile)
	y := a.world.columnTop(x)
	b := a.world.At(x, y)
	if b != bwGrass && b != bwSand {
		t.Skip("spawn is not on soil")
	}
	a.hoverX, a.hoverY, a.hoverValid = x, y, true
	a.mineTx, a.mineTy = -1, -1
	a.mining = true
	for i := 0; i < 30 && a.world.At(x, y) != bwAir; i++ {
		a.stepMining(0.1)
	}
	if a.world.At(x, y) != bwAir {
		t.Fatal("mining did not break the block")
	}
	if a.mineProg != 0 {
		t.Fatalf("mine progress = %v after break, want 0", a.mineProg)
	}
}

func TestBWCraftPlanksFromWood(t *testing.T) {
	a := NewBlockWorldApp(nil)
	beforeWood := a.hotbarCountOf(bwWood)
	beforePlanks := a.hotbarCountOf(bwPlanks)
	if beforeWood < 1 {
		t.Fatal("expected starting wood")
	}
	if !a.canCraft(0) {
		t.Fatal("planks recipe should be craftable anywhere")
	}
	a.doCraft(0)
	if a.hotbarCountOf(bwWood) != beforeWood-1 {
		t.Fatalf("wood = %d, want %d", a.hotbarCountOf(bwWood), beforeWood-1)
	}
	if a.hotbarCountOf(bwPlanks) != beforePlanks+4 {
		t.Fatalf("planks = %d, want %d", a.hotbarCountOf(bwPlanks), beforePlanks+4)
	}
}

func TestBWCraftRequiresTable(t *testing.T) {
	a := NewBlockWorldApp(nil)
	// Recipe 3 is glass (sand×2 → glass×2) and needs a placed table.
	if a.canCraft(3) {
		t.Fatal("glass should not be craftable without a nearby table")
	}
	if a.hotbarCountOf(bwSand) < 2 {
		t.Fatal("expected starting sand")
	}
	cx := int((a.px + bwPW/2) / bwTile)
	cy := int((a.py + bwPH/2) / bwTile)
	a.world.Set(cx+1, cy, bwCraftingTable)
	if !a.nearTable() {
		t.Fatal("placed crafting table was not detected")
	}
	if !a.canCraft(3) {
		t.Fatal("glass should be craftable next to a table")
	}
	beforeSand := a.hotbarCountOf(bwSand)
	beforeGlass := a.hotbarCountOf(bwGlass)
	a.doCraft(3)
	if a.hotbarCountOf(bwSand) != beforeSand-2 {
		t.Fatalf("sand = %d, want %d", a.hotbarCountOf(bwSand), beforeSand-2)
	}
	if a.hotbarCountOf(bwGlass) != beforeGlass+2 {
		t.Fatalf("glass = %d, want %d", a.hotbarCountOf(bwGlass), beforeGlass+2)
	}
}

func TestBWNewBlocksValid(t *testing.T) {
	if bwNames[bwCraftingTable] != "工作台" || bwNames[bwBrick] != "砖块" {
		t.Fatalf("new block names wrong: %q %q", bwNames[bwCraftingTable], bwNames[bwBrick])
	}
	if bwHard[bwCraftingTable] <= 0 || bwHard[bwBrick] <= 0 {
		t.Fatal("new blocks should be mineable")
	}
	w := newBWWorld(3)
	w.Set(5, 5, bwCraftingTable)
	w.Set(6, 5, bwBrick)
	got, err := bwDecodeRLE(w.rle(), len(w.Tiles))
	if err != nil {
		t.Fatal(err)
	}
	if got[w.index(5, 5, bwMidZ)] != bwCraftingTable || got[w.index(5, 5, bwMidZ)+1] != bwBrick {
		t.Fatal("new blocks did not survive RLE round trip")
	}
	if _, err := bwDecodeRLE([]byte{byte(bwBlockCount), 1}, 1); err == nil {
		t.Fatal("out-of-range block should be rejected")
	}
}

func TestBWPaintModes(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.addFloat(int(a.px/bwTile), int(a.py/bwTile), "+1 泥土", 0xF0F0A0)
	for _, mode := range []bool{false, true} {
		a.view3D = mode
		a.craftOpen = mode
		c := ui.NewCanvas(960, 640)
		a.Paint(nil, nil, c, ui.Rect{0, 0, 960, 640})
	}
}

func TestBWFloatTextLifecycle(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.addFloat(10, 10, "测试", 0xFFFFFF)
	if len(a.floats) != 1 {
		t.Fatalf("floats = %d, want 1", len(a.floats))
	}
	a.stepFloats(0.5)
	if len(a.floats) != 1 {
		t.Fatal("float should still be alive")
	}
	a.stepFloats(1.0)
	if len(a.floats) != 0 {
		t.Fatal("float should have expired")
	}
}

func TestBWWorldIsVolumetric(t *testing.T) {
	w := newBWWorld(2026)
	if w.D != bwD || w.At3(5, 5, 0) == w.At3(5, 5, bwD-1) && w.At3(5, 5, 0) != bwAir {
		t.Fatalf("world depth %d does not expose distinct slices", w.D)
	}
	diff := 0
	for y := 0; y < w.H; y++ {
		if w.At3(80, y, 3) != w.At3(80, y, bwD-3) {
			diff++
		}
	}
	if diff == 0 {
		t.Fatal("different depths have identical columns; world is only extruded 2D")
	}
	wood, leaves, coal := 0, 0, 0
	for z := 0; z < w.D; z++ {
		for x := 0; x < w.W; x++ {
			for y := 0; y < w.H; y++ {
				switch w.At3(x, y, z) {
				case bwWood:
					wood++
				case bwLeaves:
					leaves++
				case bwCoal:
					coal++
				}
			}
		}
	}
	if wood == 0 || leaves == 0 || coal == 0 {
		t.Fatalf("3D world lacks props: wood %d leaves %d coal %d", wood, leaves, coal)
	}
}

func TestBW3DRaycastMiningAndPlacing(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(t.TempDir(), "save.json")
	a.pitch = 1.2
	a.updateHover3()
	if !a.hover3Valid {
		t.Fatal("looking down from spawn did not hit the ground")
	}
	bx, by, bz := a.hover3X, a.hover3Y, a.hover3Z
	b := a.world.At3(bx, by, bz)
	if b == bwAir || b == bwBedrock {
		t.Fatalf("hovered block is %s", bwNames[b])
	}
	if !a.breakBlock3(bx, by, bz) {
		t.Fatal("breakBlock3 returned false")
	}
	if a.world.At3(bx, by, bz) != bwAir {
		t.Fatal("3D block was not removed")
	}
	a.sel = 1
	start := a.hotbar[1].Count
	a.placeBlock3(bx, by, bz)
	if a.world.At3(bx, by, bz) != bwDirt {
		t.Fatalf("placed block is %s, want dirt", bwNames[a.world.At3(bx, by, bz)])
	}
	if a.hotbar[1].Count != start-1 {
		t.Fatalf("dirt count = %d, want %d", a.hotbar[1].Count, start-1)
	}
}

func TestBW3DRenderProducesTerrain(t *testing.T) {
	a := NewBlockWorldApp(nil)
	c := ui.NewCanvas(960, 640)
	a.Paint(nil, nil, c, ui.Rect{0, 0, 960, 640})
	distinct := map[uint32]bool{}
	for y := 0; y < 640; y += 7 {
		for x := 0; x < 960; x += 7 {
			distinct[c.Pix[y*c.Stride+x]] = true
		}
	}
	if len(distinct) < 8 {
		t.Fatalf("3D frame has only %d colors; terrain may not be rendered", len(distinct))
	}
	cx, cy := 480, 320
	found := false
	for dx := -6; dx <= 6; dx++ {
		if c.Pix[cy*c.Stride+cx+dx] == 0xF0F0F0 {
			found = true
		}
	}
	if !found {
		t.Fatal("crosshair is missing from the 3D view")
	}
}

func TestBW3DSaveRoundTrip(t *testing.T) {
	dir := t.TempDir()
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(dir, "world.json")
	a.pitch = 0.35
	a.yaw = 1.1
	a.pz += 19
	bx, by, bz := int(a.px/bwTile), int(a.py/bwPH), int(a.pz/bwTile)
	a.world.Set3(bx, by, bz, bwAir)
	if err := a.writeSave(); err != nil {
		t.Fatal(err)
	}
	b := NewBlockWorldApp(nil)
	b.savePath = a.savePath
	b.loadWorld(false)
	if b.world.D != bwD {
		t.Fatalf("depth = %d, want %d", b.world.D, bwD)
	}
	if b.world.At3(bx, by, bz) != bwAir {
		t.Fatal("3D edit was not restored")
	}
	if b.pz != a.pz || b.yaw != a.yaw || b.pitch != a.pitch {
		t.Fatalf("camera not restored: z %v/%v yaw %v/%v pitch %v/%v",
			b.pz, a.pz, b.yaw, a.yaw, b.pitch, a.pitch)
	}
}

func TestBW3DMouseLookAndNoArrowLook(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.view3D = true
	d := &Desktop{}
	client := ui.Rect{0, 0, 960, 640}
	a.client = client
	a.mouseInit = false
	a.lastMouseX, a.lastMouseY = 400, 300
	// The first move only anchors the pointer; it must not jerk the camera.
	a.Mouse(d, nil, client, MouseEvent{Kind: MouseMove, X: 400, Y: 300})
	yaw0, pitch0 := a.yaw, a.pitch
	a.Mouse(d, nil, client, MouseEvent{Kind: MouseMove, X: 460, Y: 300})
	if !(a.yaw < yaw0) {
		t.Fatalf("moving the mouse right should turn right: yaw %.3f -> %.3f", yaw0, a.yaw)
	}
	a.Mouse(d, nil, client, MouseEvent{Kind: MouseMove, X: 460, Y: 330})
	if !(a.pitch > pitch0) {
		t.Fatalf("moving the mouse down should look down: pitch %.3f -> %.3f", pitch0, a.pitch)
	}
	// Moving the mouse over the hotbar must not turn the camera.
	yawHot := a.yaw
	hb := hotbarRect(client, 4)
	a.Mouse(d, nil, client, MouseEvent{Kind: MouseMove, X: hb.X + 4, Y: hb.Y + 4})
	if a.yaw != yawHot {
		t.Fatalf("hovering the hotbar rotated the camera: yaw %.3f -> %.3f", yawHot, a.yaw)
	}
	// Arrow keys no longer rotate the view.
	yaw1 := a.yaw
	a.Key(d, nil, KeyEvent{Name: "Right"})
	a.Key(d, nil, KeyEvent{Name: "Left"})
	a.Key(d, nil, KeyEvent{Name: "Up"})
	a.Key(d, nil, KeyEvent{Name: "Down"})
	now := time.Now()
	for i := 0; i < 12; i++ {
		a.Animate(d, nil, now.Add(time.Duration(i+1)*40*time.Millisecond))
	}
	if a.yaw != yaw1 {
		t.Fatalf("arrow keys must not rotate the view: yaw %.3f -> %.3f", yaw1, a.yaw)
	}
}

func TestBW3DRightClickPlacesBlock(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(t.TempDir(), "save.json")
	a.view3D = true
	a.pitch = 1.2
	a.updateHover3()
	if !a.hover3Valid {
		t.Fatal("looking down from spawn did not hit the ground")
	}
	// Clear the hovered block first so the crosshair points at an empty cell
	// that is not inside the player.
	if !a.breakBlock3(a.hover3X, a.hover3Y, a.hover3Z) {
		t.Fatal("breakBlock3 failed")
	}
	a.sel = 1
	start := a.hotbar[1].Count
	if !a.RightClick(&Desktop{}, nil, 0, 0) {
		t.Fatal("RightClick should be consumed by the game")
	}
	if a.hotbar[1].Count != start-1 {
		t.Fatalf("dirt count = %d, want %d", a.hotbar[1].Count, start-1)
	}
	if got := a.world.At3(a.hover3PX, a.hover3PY, a.hover3PZ); got != bwDirt {
		t.Fatalf("right-click did not place dirt at the crosshair: got %s", bwNames[got])
	}
	// F is the keyboard fallback for placing.
	a.updateHover3()
	if a.hover3Valid {
		a.sel = 2
		stoneBefore := a.hotbar[2].Count
		a.Key(&Desktop{}, nil, KeyEvent{Name: "F", Rune: 'f'})
		if a.hotbar[2].Count != stoneBefore-1 && a.hotbar[2].Count != stoneBefore {
			t.Fatalf("F key changed the wrong slot: %d -> %d", stoneBefore, a.hotbar[2].Count)
		}
	}
}

func TestBW3DDropWithQAndPickUp(t *testing.T) {
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(t.TempDir(), "save.json")
	a.view3D = true
	a.pitch = 0
	d := &Desktop{}
	a.sel = 1
	start := a.hotbar[1].Count
	if !a.Key(d, nil, KeyEvent{Name: "Q", Rune: 'q'}) {
		t.Fatal("Q key was not handled")
	}
	if a.hotbar[1].Count != start-1 {
		t.Fatalf("dirt count = %d, want %d", a.hotbar[1].Count, start-1)
	}
	if len(a.drops) != 1 || a.drops[0].Block != bwDirt {
		t.Fatalf("drops = %+v, want one dirt block", a.drops)
	}
	// Let it tumble to the ground; it must stay there while the player is away.
	for i := 0; i < 80; i++ {
		a.stepDrops(0.05)
	}
	if len(a.drops) != 1 {
		t.Fatal("dropped block disappeared before the player walked to it")
	}
	if a.drops[0].Age < 0.4 {
		t.Fatal("drop age did not advance")
	}
	// Walking onto the drop picks it back up.
	dr := a.drops[0]
	a.px = dr.X - bwPW/2
	a.py = dr.Y - bwPH/2
	a.pz = dr.Z - bwPW/2
	a.stepDrops(0.05)
	if len(a.drops) != 0 {
		t.Fatal("drop was not picked up when the player walked over it")
	}
	if a.hotbar[1].Count != start {
		t.Fatalf("dirt count after pickup = %d, want %d", a.hotbar[1].Count, start)
	}
}

func TestBW2DDropWithQAndSaveRoundTrip(t *testing.T) {
	dir := t.TempDir()
	a := NewBlockWorldApp(nil)
	a.savePath = filepath.Join(dir, "world.json")
	a.view3D = false
	a.sel = 3
	start := a.hotbar[3].Count
	if !a.Key(&Desktop{}, nil, KeyEvent{Name: "Q", Rune: 'q'}) {
		t.Fatal("Q key was not handled in 2D view")
	}
	if a.hotbar[3].Count != start-1 || len(a.drops) != 1 {
		t.Fatalf("2D drop failed: count %d -> %d, drops %d", start, a.hotbar[3].Count, len(a.drops))
	}
	// Move the player far away so the drop is not collected before saving.
	a.px -= 120
	if err := a.writeSave(); err != nil {
		t.Fatal(err)
	}
	b := NewBlockWorldApp(nil)
	b.savePath = a.savePath
	b.loadWorld(false)
	if len(b.drops) != 1 || b.drops[0].Block != a.drops[0].Block {
		t.Fatalf("drops not restored: %+v", b.drops)
	}
}
