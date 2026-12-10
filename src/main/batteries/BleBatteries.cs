// Bluetooth LE devices whose battery Windows doesn't show (issues #237, #240, #218): many mice have
// the standard Battery Service (0x180F) but Windows never copies its level onto the device. This reads
// it directly, read-only: paired devices only, no exclusive access, the way BlueGauge does.
// Prints one JSON line: [{"id":"ble:<mac>","name":...,"kind":"bluetooth","capacity":N,"connected":true}].
// A device without the Battery Service, or asleep, is left out.
//
// AirPods Max and Beats headphones (issues #452, #286) get no level in Windows and have no Battery Service,
// but they send Apple's "proximity pairing" status (Apple data, type 07) all the time, the one an iPhone's
// battery pop-up shows. This listens for it (passively: nothing is sent) while such a headset is connected
// and lists it under its classic MAC. The level comes in steps of 10 %. Matched to the paired headset by
// its model, which is the PID Windows gives it (_VID&0001004C_PID&201F), and the strongest signal: the
// broadcast address is random. Read the same way by AirPodsDesktop, OpenPods, LibrePods and the
// furiousMAC Continuity dissector. Not confirmed on hardware.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Windows.Foundation;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Storage.Streams;

static class Program
{
    const uint FILTER_PRESENT = 0x100, FILTER_CLASS = 0x200;
    const string BLUETOOTH_CLASS = "{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}";

    [StructLayout(LayoutKind.Sequential)]
    struct PropertyKey { public Guid Fmtid; public uint Pid; }
    static PropertyKey Key(string guid, uint pid) { PropertyKey k; k.Fmtid = new Guid(guid); k.Pid = pid; return k; }
    static readonly PropertyKey BATTERY = Key("104EA319-6EE2-4701-BD47-8DDBF425BBE5", 2);
    static readonly PropertyKey NAME = Key("b725f130-47ef-101a-a5f1-02608c9eebac", 10);
    static readonly PropertyKey CONNECTED = Key("83DA6326-97A6-4088-9453-A1923F573B29", 15);
    const uint FILTER_ENUMERATOR = 0x1;

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Get_Device_ID_List_SizeW(out int length, string filter, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Get_Device_ID_ListW(string filter, char[] buffer, int length, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Locate_DevNodeW(out uint node, string id, uint flags);
    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode)]
    static extern int CM_Get_DevNode_PropertyW(uint node, ref PropertyKey key, out uint type, byte[] buffer, ref int size, uint flags);

    static byte[] Read(uint node, PropertyKey key)
    {
        uint type;
        int size = 512;
        byte[] buffer = new byte[size];
        if (CM_Get_DevNode_PropertyW(node, ref key, out type, buffer, ref size, 0) != 0) return null;
        Array.Resize(ref buffer, size);
        return buffer;
    }

    static string[] Ids()
    {
        uint flags = FILTER_CLASS | FILTER_PRESENT;
        int length;
        if (CM_Get_Device_ID_List_SizeW(out length, BLUETOOTH_CLASS, flags) != 0) return new string[0];
        char[] ids = new char[length];
        if (CM_Get_Device_ID_ListW(BLUETOOTH_CLASS, ids, length, flags) != 0) return new string[0];
        return new string(ids).Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries);
    }

    // Waits for a WinRT call without System.Runtime.WindowsRuntime (its AsTask needs the union
    // Windows.winmd, which only the Windows SDK has; the .NET compiler in Windows does not).
    static T Wait<T>(IAsyncOperation<T> op, int timeoutMs)
    {
        var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
        while (op.Status == AsyncStatus.Started)
        {
            if (DateTime.UtcNow > deadline) { op.Cancel(); throw new TimeoutException(); }
            Thread.Sleep(10);
        }
        if (op.Status != AsyncStatus.Completed) throw new InvalidOperationException(op.Status.ToString());
        return op.GetResults();
    }

    static int Level(ulong address)
    {
        using (var device = Wait(BluetoothLEDevice.FromBluetoothAddressAsync(address), 3000))
        {
            if (device == null) return -1;
            var services = Wait(device.GetGattServicesForUuidAsync(GattServiceUuids.Battery, BluetoothCacheMode.Uncached), 5000);
            if (services.Status != GattCommunicationStatus.Success) return -1;
            foreach (var service in services.Services)
            {
                using (service)
                {
                    var chars = Wait(service.GetCharacteristicsForUuidAsync(GattCharacteristicUuids.BatteryLevel, BluetoothCacheMode.Uncached), 3000);
                    if (chars.Status != GattCommunicationStatus.Success) continue;
                    foreach (var c in chars.Characteristics)
                    {
                        var value = Wait(c.ReadValueAsync(BluetoothCacheMode.Uncached), 3000);
                        if (value.Status != GattCommunicationStatus.Success || value.Value.Length < 1) continue;
                        byte level = DataReader.FromBuffer(value.Value).ReadByte();
                        if (level <= 100) return level;
                    }
                }
            }
        }
        return -1;
    }

    // ---- XP-Pen tablets over Bluetooth LE (issue #329) ----
    // XP-Pen's own driver (XPPenWin 4.0.22: HuBleLib.dll, XPPenTablet.exe CBleTabletV2; read 2026-12-10) doesn't
    // use the Battery Service: it writes 02 B8 04 to characteristic ..0001 of service FFE0 and takes the
    // F2 frame from its notify characteristics ..0002 / ..0003 (..0003 sends two frames in one value):
    // <x> F2 <x> <percent> <1 = charging>. Linux reads the same F2 frame from XP-Pen's USB dongles.
    // Not confirmed on hardware.
    static readonly Guid XPPEN_SERVICE = new Guid("0000ffe0-0000-1000-8000-00805f9b34fb");

    static HashSet<string> XpPenMacs()
    {
        var macs = new HashSet<string>();
        int length;
        uint flags = FILTER_ENUMERATOR | FILTER_PRESENT;
        if (CM_Get_Device_ID_List_SizeW(out length, "HID", flags) != 0) return macs;
        char[] buffer = new char[length];
        if (CM_Get_Device_ID_ListW("HID", buffer, length, flags) != 0) return macs;
        foreach (string id in new string(buffer).Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries))
        {
            var m = System.Text.RegularExpressions.Regex.Match(id, @"VID&0228BD_PID&[0-9A-F]{4}_REV&[0-9A-F]{4}_([0-9A-F]{12})", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (m.Success) macs.Add(m.Groups[1].Value.ToUpperInvariant());
        }
        return macs;
    }

    // <x> F2 <x> <percent> <charging>: the level and whether it charges, or null.
    public static int[] XpPenFrame(byte[] f)
    {
        if (f == null || f.Length < 5 || f[1] != 0xF2 || f[3] < 1 || f[3] > 100) return null;
        return new[] { (int)f[3], f[4] == 1 ? 1 : 0 };
    }

    static int ShortUuid(Guid g) { byte[] b = g.ToByteArray(); return b[0] | (b[1] << 8); }

    static int[] XpPenLevel(ulong address)
    {
        using (var device = Wait(BluetoothLEDevice.FromBluetoothAddressAsync(address), 3000))
        {
            if (device == null) return null;
            var services = Wait(device.GetGattServicesForUuidAsync(XPPEN_SERVICE, BluetoothCacheMode.Uncached), 5000);
            if (services.Status != GattCommunicationStatus.Success) return null;
            foreach (var service in services.Services)
            {
                using (service)
                {
                    var chars = Wait(service.GetCharacteristicsAsync(BluetoothCacheMode.Uncached), 3000);
                    if (chars.Status != GattCommunicationStatus.Success) continue;
                    GattCharacteristic write = null;
                    var notify = new List<GattCharacteristic>();
                    foreach (var c in chars.Characteristics)
                    {
                        int id = ShortUuid(c.Uuid);
                        if (id == 1) write = c;
                        else if (id == 2 || id == 3) notify.Add(c);
                    }
                    if (write == null || notify.Count == 0) continue;
                    object gate = new object();
                    int[] result = null;
                    foreach (var c in notify)
                    {
                        bool split = ShortUuid(c.Uuid) == 3;
                        c.ValueChanged += (sender, e) =>
                        {
                            byte[] v = new byte[e.CharacteristicValue.Length];
                            DataReader.FromBuffer(e.CharacteristicValue).ReadBytes(v);
                            var frames = new List<byte[]>();
                            if (split && v.Length >= 16)
                            {
                                byte[] a = new byte[v.Length / 2], b = new byte[v.Length / 2];
                                Array.Copy(v, 0, a, 0, a.Length);
                                Array.Copy(v, a.Length, b, 0, b.Length);
                                frames.Add(a); frames.Add(b);
                            }
                            else frames.Add(v);
                            foreach (var f in frames)
                            {
                                int[] r = XpPenFrame(f);
                                if (r != null) lock (gate) result = r;
                            }
                        };
                        // Shared: XP-Pen's driver keeps its own subscription. Left on afterwards for the same reason.
                        Wait(c.WriteClientCharacteristicConfigurationDescriptorAsync(GattClientCharacteristicConfigurationDescriptorValue.Notify), 3000);
                    }
                    var writer = new DataWriter();
                    writer.WriteBytes(new byte[] { 0x02, 0xB8, 0x04, 0, 0, 0, 0, 0, 0, 0 });
                    var request = writer.DetachBuffer();
                    for (int attempt = 0; attempt < 2; attempt++)
                    {
                        Wait(write.WriteValueAsync(request), 3000);
                        var end = DateTime.UtcNow.AddMilliseconds(attempt == 0 ? 3000 : 2000);
                        while (DateTime.UtcNow < end)
                        {
                            lock (gate) { if (result != null) return result; }
                            Thread.Sleep(50);
                        }
                    }
                }
            }
        }
        return null;
    }

    // ---- Apple proximity pairing ----
    class AppleTarget { public string Mac; public int Model; public string Name; public byte[] Best; public int Rssi = -999; }

    // Headsets with one battery field: AirPods Max (Lightning, USB-C x2), Beats Studio3, Solo3, BeatsX, Powerbeats3.
    static readonly int[] SINGLE = { 0x200A, 0x201F, 0x202D, 0x2009, 0x2006, 0x2005, 0x2003 };
    static int Family(int model) { return model == 0x202D ? 0x201F : model; }

    // 07 19 <prefix> <model lo hi> <status> <battery nibbles> <charging bits | case> ..: the level in tenths
    // (0 = under 10 %, 10 = full, 15 = unknown) and whether it charges, or null.
    public static int[] AppleLevel(byte[] d)
    {
        if (d == null || d.Length != 27 || d[0] != 0x07 || d[1] != 0x19) return null;
        if (Array.IndexOf(SINGLE, d[3] | (d[4] << 8)) < 0) return null;
        int n = d[6] & 0x0F, chg = 0x10;
        // The other side's field, as AirPodsDesktop falls back. That field is unused (0) on these headsets (the
        // captured AirPods Max), so a 0 there is no level, not "under 10 %".
        if (n == 0x0F) { n = d[6] >> 4; chg = 0x20; if (n == 0) return null; }
        if (n > 10) return null;
        return new[] { n == 0 ? 5 : n * 10, (d[7] & chg) != 0 ? 1 : 0 };
    }

    // Connected Apple classic headsets (by MAC), from their service nodes' ids, with a name from their device node.
    static List<AppleTarget> AppleTargets()
    {
        var targets = new List<AppleTarget>();
        int length;
        uint flags = FILTER_ENUMERATOR | FILTER_PRESENT;
        if (CM_Get_Device_ID_List_SizeW(out length, "BTHENUM", flags) != 0) return targets;
        char[] buffer = new char[length];
        if (CM_Get_Device_ID_ListW("BTHENUM", buffer, length, flags) != 0) return targets;
        var models = new Dictionary<string, int>();
        foreach (string id in new string(buffer).Split(new[] { '\0' }, StringSplitOptions.RemoveEmptyEntries))
        {
            var m = System.Text.RegularExpressions.Regex.Match(id, @"_VID&0001004C_PID&([0-9A-F]{4})\\.*&([0-9A-F]{12})_C[0-9A-F]+$", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (m.Success) models[m.Groups[2].Value.ToUpperInvariant()] = Convert.ToInt32(m.Groups[1].Value, 16);
        }
        if (models.Count == 0) return targets;
        foreach (string id in Ids())
        {
            var dev = System.Text.RegularExpressions.Regex.Match(id, @"^BTHENUM\\DEV_([0-9A-F]{12})\\", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!dev.Success) continue;
            string mac = dev.Groups[1].Value.ToUpperInvariant();
            int model;
            if (!models.TryGetValue(mac, out model) || Array.IndexOf(SINGLE, model) < 0) continue;
            uint node;
            if (CM_Locate_DevNodeW(out node, id, 0) != 0) continue;
            if (Read(node, BATTERY) != null) continue; // Windows has a level: the other helper lists it
            byte[] connected = Read(node, CONNECTED);
            if (connected == null || connected[0] == 0) continue;
            byte[] name = Read(node, NAME);
            targets.Add(new AppleTarget { Mac = mac, Model = model, Name = name == null ? "Bluetooth headset" : Encoding.Unicode.GetString(name).TrimEnd('\0') });
        }
        // Two connected headsets of one model can't be told apart: skip both.
        // Count first: RemoveAll moves items while its predicate runs, so counting inside it depends on the order.
        var families = new Dictionary<int, int>();
        foreach (var t in targets)
        {
            int n;
            families.TryGetValue(Family(t.Model), out n);
            families[Family(t.Model)] = n + 1;
        }
        targets.RemoveAll(t => families[Family(t.Model)] > 1);
        return targets;
    }

    static void ListenApple(List<AppleTarget> targets)
    {
        var watcher = new BluetoothLEAdvertisementWatcher();
        watcher.ScanningMode = BluetoothLEScanningMode.Passive;
        object gate = new object();
        DateTime? allSeenAt = null;
        watcher.Received += (sender, e) =>
        {
            int rssi = e.RawSignalStrengthInDBm;
            if (rssi == -127 || rssi < -80) return;
            foreach (var md in e.Advertisement.ManufacturerData)
            {
                if (md.CompanyId != 0x004C || md.Data.Length != 27) continue;
                byte[] d = new byte[27];
                DataReader.FromBuffer(md.Data).ReadBytes(d);
                if (AppleLevel(d) == null) continue;
                int model = d[3] | (d[4] << 8);
                lock (gate)
                {
                    foreach (var t in targets)
                    {
                        if (Family(t.Model) != Family(model) || rssi <= t.Rssi) continue;
                        t.Best = d;
                        t.Rssi = rssi;
                    }
                    if (allSeenAt == null && targets.TrueForAll(t => t.Best != null)) allSeenAt = DateTime.UtcNow;
                }
            }
        };
        watcher.Start();
        var end = DateTime.UtcNow.AddSeconds(6);
        while (DateTime.UtcNow < end && watcher.Status != BluetoothLEAdvertisementWatcherStatus.Aborted)
        {
            lock (gate) { if (allSeenAt != null && DateTime.UtcNow - allSeenAt.Value > TimeSpan.FromSeconds(1.5)) break; }
            Thread.Sleep(50);
        }
        watcher.Stop();
    }

    static string Quote(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }

    // --all also reads devices Windows already has a level for (to check this read against Windows).
    // --only <MAC,MAC> reads just those devices: the app's timer asks only for the ones it tracks, so a
    // paired device nobody added isn't woken every few minutes.
    static int Main(string[] args)
    {
        bool all = Array.IndexOf(args, "--all") >= 0;
        HashSet<string> only = null;
        int onlyAt = Array.IndexOf(args, "--only");
        if (onlyAt >= 0 && onlyAt + 1 < args.Length)
            only = new HashSet<string>(args[onlyAt + 1].ToUpperInvariant().Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries));
        Console.OutputEncoding = new UTF8Encoding(false);
        var found = new List<string>();
        var seen = new HashSet<string>();
        // The app stops this after 60 s; stop at 45 s so what was read still gets printed. Devices that
        // are paired but away take seconds each.
        var stopAt = DateTime.UtcNow.AddSeconds(45);
        HashSet<string> xppen;
        try { xppen = XpPenMacs(); }
        catch (Exception) { xppen = new HashSet<string>(); }
        foreach (string id in Ids())
        {
            if (DateTime.UtcNow > stopAt) break;
            var m = System.Text.RegularExpressions.Regex.Match(id, @"^BTHLE\\DEV_([0-9A-F]{12})\\", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (!m.Success) continue;
            string mac = m.Groups[1].Value.ToUpperInvariant();
            if (!seen.Add(mac)) continue;
            if (only != null && !only.Contains(mac)) continue;
            uint node;
            if (CM_Locate_DevNodeW(out node, id, 0) != 0) continue;
            if (!all && Read(node, BATTERY) != null) continue; // Windows already has it: the other helper lists it
            int level;
            try { level = Level(Convert.ToUInt64(mac, 16)); }
            catch (Exception) { level = -1; }
            string charging = "";
            if (level < 0 && xppen.Contains(mac))
            {
                int[] pen = null;
                try { pen = XpPenLevel(Convert.ToUInt64(mac, 16)); }
                catch (Exception) { }
                if (pen != null) { level = pen[0]; charging = ",\"charging\":" + (pen[1] == 1 ? "true" : "false"); }
            }
            if (level < 0) continue;
            byte[] name = Read(node, NAME);
            string label = name == null ? "Bluetooth device" : Encoding.Unicode.GetString(name).TrimEnd('\0');
            found.Add("{\"id\":" + Quote("ble:" + mac) + ",\"name\":" + Quote(label) + ",\"kind\":\"bluetooth\",\"capacity\":" + level + ",\"connected\":true" + charging + "}");
        }
        try
        {
            var apple = AppleTargets();
            if (only != null) apple.RemoveAll(t => !only.Contains(t.Mac));
            if (apple.Count > 0) ListenApple(apple);
            foreach (var t in apple)
            {
                int[] level = AppleLevel(t.Best);
                if (level == null || !seen.Add(t.Mac)) continue;
                found.Add("{\"id\":" + Quote("ble:" + t.Mac) + ",\"name\":" + Quote(t.Name) + ",\"kind\":\"bluetooth\",\"capacity\":" + level[0] +
                    ",\"connected\":true,\"charging\":" + (level[1] == 1 ? "true" : "false") + "}");
            }
        }
        catch (Exception) { }
        Console.Out.WriteLine("[" + string.Join(",", found.ToArray()) + "]");
        return 0;
    }
}
