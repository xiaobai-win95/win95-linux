package hostinstaller

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
)

const (
	gptSectorSize  = 512
	gptHeaderLBA   = 1
	gptEntriesLBA  = 2
	gptMinEntries  = 128
	gptBackupSpace = 33
)

var efiSystemGUID = [16]byte{0x28, 0x73, 0x2A, 0xC1, 0x1F, 0xF8, 0xD2, 0x11, 0xBA, 0x4B, 0x00, 0xA0, 0xC9, 0x3E, 0xC9, 0x3B}

type InstallerGPT struct {
	ImageSize      int64
	DiskGUID       [16]byte
	Header         []byte
	Entries        []byte
	EntrySize      uint32
	EntryCount     uint32
	EntryLBA       uint64
	FirstUsable    uint64
	OldLastUsable  uint64
	PartitionLBA   uint64
	PartitionEnd   uint64
	PartitionIndex int
}

func InspectInstallerImage(r io.ReaderAt, imageSize int64) (*InstallerGPT, error) {
	if imageSize < 2*gptSectorSize || imageSize%gptSectorSize != 0 {
		return nil, fmt.Errorf("installer image size %d is not a valid GPT disk size", imageSize)
	}
	header := make([]byte, gptSectorSize)
	if _, err := r.ReadAt(header, gptSectorSize); err != nil {
		return nil, fmt.Errorf("read primary GPT header: %w", err)
	}
	g, err := parseGPTHeader(header, imageSize, true)
	if err != nil {
		return nil, err
	}
	if g.EntryLBA != gptEntriesLBA {
		return nil, fmt.Errorf("unexpected primary partition entry LBA %d", g.EntryLBA)
	}
	entriesBytes := int64(g.EntrySize) * int64(g.EntryCount)
	if entriesBytes <= 0 || entriesBytes > 1<<20 {
		return nil, errors.New("unreasonable GPT partition entry table size")
	}
	g.Entries = make([]byte, entriesBytes)
	if _, err := r.ReadAt(g.Entries, int64(gptEntriesLBA)*gptSectorSize); err != nil {
		return nil, fmt.Errorf("read GPT partition entries: %w", err)
	}
	stored := binary.LittleEndian.Uint32(header[88:92])
	if crc32.ChecksumIEEE(g.Entries) != stored {
		return nil, errors.New("primary GPT partition entry checksum mismatch")
	}
	found := false
	for i := uint32(0); i < g.EntryCount; i++ {
		off := int(i * g.EntrySize)
		entry := g.Entries[off : off+int(g.EntrySize)]
		zero := true
		for _, b := range entry {
			if b != 0 {
				zero = false
				break
			}
		}
		if zero {
			continue
		}
		var typ [16]byte
		copy(typ[:], entry[:16])
		if typ != efiSystemGUID {
			return nil, fmt.Errorf("partition %d is not an EFI system partition", i+1)
		}
		if found {
			return nil, errors.New("installer image contains more than one EFI system partition")
		}
		found = true
		g.PartitionIndex = int(i)
		g.PartitionLBA = binary.LittleEndian.Uint64(entry[32:40])
		g.PartitionEnd = binary.LittleEndian.Uint64(entry[40:48])
	}
	if !found {
		return nil, errors.New("installer image has no EFI system partition")
	}
	if g.PartitionLBA < g.FirstUsable || g.PartitionEnd > g.OldLastUsable || g.PartitionEnd < g.PartitionLBA {
		return nil, errors.New("installer EFI partition lies outside the GPT usable area")
	}
	backupHeader := make([]byte, gptSectorSize)
	last := imageSize/gptSectorSize - 1
	if _, err := r.ReadAt(backupHeader, last*gptSectorSize); err != nil {
		return nil, fmt.Errorf("read backup GPT header: %w", err)
	}
	backup, err := parseGPTHeader(backupHeader, imageSize, false)
	if err != nil {
		return nil, err
	}
	if backup.HeaderLBA() != uint64(last) || backup.OldLastUsable != g.OldLastUsable {
		return nil, errors.New("backup GPT does not match primary GPT")
	}
	backupEntriesLA := backup.EntryLBA
	backupEntries := make([]byte, entriesBytes)
	if _, err := r.ReadAt(backupEntries, int64(backupEntriesLA)*gptSectorSize); err != nil {
		return nil, fmt.Errorf("read backup GPT entries: %w", err)
	}
	if !bytes.Equal(backupEntries, g.Entries) {
		return nil, errors.New("backup GPT partition entries differ from primary")
	}
	g.DiskGUID = backup.DiskGUID
	return g, nil
}

func parseGPTHeader(header []byte, imageSize int64, primary bool) (*InstallerGPT, error) {
	if len(header) < 92 || string(header[:8]) != "EFI PART" {
		return nil, errors.New("missing GPT header signature")
	}
	headerSize := binary.LittleEndian.Uint32(header[12:16])
	if headerSize < 92 || headerSize > gptSectorSize {
		return nil, fmt.Errorf("invalid GPT header size %d", headerSize)
	}
	storedCRC := binary.LittleEndian.Uint32(header[16:20])
	check := append([]byte(nil), header[:headerSize]...)
	for i := 16; i < 20; i++ {
		check[i] = 0
	}
	if crc32.ChecksumIEEE(check) != storedCRC {
		return nil, errors.New("GPT header checksum mismatch")
	}
	current := binary.LittleEndian.Uint64(header[24:32])
	backup := binary.LittleEndian.Uint64(header[32:40])
	firstUsable := binary.LittleEndian.Uint64(header[40:48])
	lastUsable := binary.LittleEndian.Uint64(header[48:56])
	entryLBA := binary.LittleEndian.Uint64(header[72:80])
	entryCount := binary.LittleEndian.Uint32(header[80:84])
	entrySize := binary.LittleEndian.Uint32(header[84:88])
	if entryCount == 0 || entryCount > 4096 || entrySize < 128 || entrySize%8 != 0 || entrySize > 4096 {
		return nil, errors.New("invalid GPT partition entry geometry")
	}
	entrySectors := (uint64(entrySize)*uint64(entryCount) + gptSectorSize - 1) / gptSectorSize
	if entryLBA < gptEntriesLBA || (entryLBA < firstUsable && entryLBA+entrySectors > firstUsable) {
		return nil, errors.New("GPT partition entries overlap the usable area")
	}
	total := uint64(imageSize / gptSectorSize)
	if primary {
		if current != gptHeaderLBA || backup >= total {
			return nil, errors.New("primary GPT header points outside the image")
		}
	} else {
		if current >= total || backup != gptHeaderLBA {
			return nil, errors.New("backup GPT header points outside the image")
		}
	}
	if firstUsable > lastUsable || lastUsable >= total {
		return nil, errors.New("GPT usable area is outside the image")
	}
	var diskGUID [16]byte
	copy(diskGUID[:], header[56:72])
	g := &InstallerGPT{
		ImageSize:     imageSize,
		DiskGUID:      diskGUID,
		Header:        append([]byte(nil), header[:headerSize]...),
		EntrySize:     entrySize,
		EntryCount:    entryCount,
		EntryLBA:      entryLBA,
		FirstUsable:   firstUsable,
		OldLastUsable: lastUsable,
	}
	return g, nil
}

func (g *InstallerGPT) HeaderLBA() uint64 {
	if len(g.Header) < 32 {
		return 0
	}
	return binary.LittleEndian.Uint64(g.Header[24:32])
}

func (g *InstallerGPT) ExpandedPartitionEnd(diskSize int64) (uint64, bool, error) {
	total := uint64(diskSize / gptSectorSize)
	if total*gptSectorSize != uint64(diskSize) {
		return 0, false, fmt.Errorf("disk size %d is not a multiple of 512 bytes", diskSize)
	}
	imageSectors := uint64(g.ImageSize / gptSectorSize)
	if total < imageSectors {
		return 0, false, fmt.Errorf("target disk is smaller than the installer image")
	}
	if total == imageSectors {
		return g.PartitionEnd, false, nil
	}
	if total <= gptBackupSpace+1 {
		return 0, false, errors.New("target disk is too small for GPT overhead")
	}
	newLast := total - gptBackupSpace - 1
	if newLast < g.PartitionLBA+1 {
		return 0, false, errors.New("target disk leaves no room for the EFI partition")
	}
	return newLast, true, nil
}

type gptPatchTarget interface {
	io.ReaderAt
	io.WriterAt
}

func (g *InstallerGPT) Patch(w gptPatchTarget, diskSize int64) (bool, error) {
	newLast, expand, err := g.ExpandedPartitionEnd(diskSize)
	if err != nil {
		return false, err
	}
	if !expand {
		return false, g.Verify(w, diskSize)
	}
	total := uint64(diskSize / gptSectorSize)
	entries := append([]byte(nil), g.Entries...)
	entryOffset := g.PartitionIndex * int(g.EntrySize)
	binary.LittleEndian.PutUint64(entries[entryOffset+40:entryOffset+48], newLast)
	entriesCRC := crc32.ChecksumIEEE(entries)

	primary := append([]byte(nil), g.Header...)
	primaryLast := newLast
	binary.LittleEndian.PutUint64(primary[32:40], total-1)
	binary.LittleEndian.PutUint64(primary[48:56], primaryLast)
	binary.LittleEndian.PutUint32(primary[88:92], entriesCRC)
	putHeaderCRC(primary)

	backup := append([]byte(nil), primary...)
	binary.LittleEndian.PutUint64(backup[24:32], total-1)
	binary.LittleEndian.PutUint64(backup[32:40], gptHeaderLBA)
	putHeaderCRC(backup)

	backupEntriesLBA := total - gptBackupSpace
	backupHeaderLBA := total - 1
	if err := writeAtAll(w, entries, int64(backupEntriesLBA)*gptSectorSize); err != nil {
		return true, fmt.Errorf("write backup GPT entries: %w", err)
	}
	if err := writeAtAll(w, backup, int64(backupHeaderLBA)*gptSectorSize); err != nil {
		return true, fmt.Errorf("write backup GPT header: %w", err)
	}
	if err := writeAtAll(w, entries, int64(gptEntriesLBA)*gptSectorSize); err != nil {
		return true, fmt.Errorf("write primary GPT entries: %w", err)
	}
	if err := writeAtAll(w, primary, int64(gptHeaderLBA)*gptSectorSize); err != nil {
		return true, fmt.Errorf("write primary GPT header: %w", err)
	}
	return true, g.Verify(w, diskSize)
}

func (g *InstallerGPT) Verify(w io.ReaderAt, diskSize int64) error {
	newLast, expand, err := g.ExpandedPartitionEnd(diskSize)
	if err != nil {
		return err
	}
	wantLastUsable := g.OldLastUsable
	if expand {
		wantLastUsable = newLast
	}
	total := uint64(diskSize / gptSectorSize)
	header := make([]byte, gptSectorSize)
	if _, err := w.ReadAt(header, gptSectorSize); err != nil {
		return fmt.Errorf("read primary GPT after patch: %w", err)
	}
	primary, err := parseGPTHeader(header, diskSize, true)
	if err != nil {
		return fmt.Errorf("primary GPT after patch: %w", err)
	}
	if binary.LittleEndian.Uint64(header[32:40]) != total-1 || primary.OldLastUsable != wantLastUsable {
		return errors.New("primary GPT was not expanded to the target disk")
	}
	entries := make([]byte, int64(g.EntrySize)*int64(g.EntryCount))
	if _, err := w.ReadAt(entries, int64(gptEntriesLBA)*gptSectorSize); err != nil {
		return fmt.Errorf("read primary GPT entries after patch: %w", err)
	}
	if crc32.ChecksumIEEE(entries) != binary.LittleEndian.Uint32(header[88:92]) {
		return errors.New("primary GPT entry checksum mismatch after patch")
	}
	entryOffset := g.PartitionIndex * int(g.EntrySize)
	if got := binary.LittleEndian.Uint64(entries[entryOffset+40 : entryOffset+48]); got != newLast {
		return fmt.Errorf("EFI partition end after patch is %d, want %d", got, newLast)
	}
	if !expand {
		return nil
	}
	backup := make([]byte, gptSectorSize)
	if _, err := w.ReadAt(backup, int64(total-1)*gptSectorSize); err != nil {
		return fmt.Errorf("read backup GPT after patch: %w", err)
	}
	bh, err := parseGPTHeader(backup, diskSize, false)
	if err != nil {
		return fmt.Errorf("backup GPT after patch: %w", err)
	}
	if bh.HeaderLBA() != total-1 || binary.LittleEndian.Uint64(backup[32:40]) != gptHeaderLBA {
		return errors.New("backup GPT location is invalid after patch")
	}
	if bh.OldLastUsable != newLast {
		return errors.New("backup GPT last usable LBA is invalid after patch")
	}
	backupEntries := make([]byte, len(entries))
	if _, err := w.ReadAt(backupEntries, int64(total-gptBackupSpace)*gptSectorSize); err != nil {
		return fmt.Errorf("read backup GPT entries after patch: %w", err)
	}
	if !bytes.Equal(backupEntries, entries) {
		return errors.New("backup GPT entries differ after patch")
	}
	return nil
}

func putHeaderCRC(header []byte) {
	if len(header) < 92 {
		return
	}
	size := binary.LittleEndian.Uint32(header[12:16])
	if int(size) > len(header) {
		return
	}
	for i := 16; i < 20; i++ {
		header[i] = 0
	}
	binary.LittleEndian.PutUint32(header[16:20], crc32.ChecksumIEEE(header[:size]))
}

func writeAtAll(w io.WriterAt, data []byte, off int64) error {
	n, err := w.WriteAt(data, off)
	if err != nil {
		return err
	}
	if n != len(data) {
		return io.ErrShortWrite
	}
	return nil
}
