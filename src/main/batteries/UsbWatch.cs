// Tells Battery Hub the moment a HID device is plugged in or pulled out, so a device switching to its
// charging cable (which shows up as a device of its own) is seen in a second or two instead of at the
// next USB scan. Windows calls back on its own (CM_Register_Notification): nothing is polled.
//
// Prints one line per change: "arrival <device path>" or "removal <device path>". Exits when its
// standard input closes, so it never outlives the app.
// Built by scripts/build-batteries.js with the C# compiler that ships with Windows (C# 5).
using System;
using System.Runtime.InteropServices;

static class UsbWatch
{
    // GUID_DEVINTERFACE_HID
    static readonly Guid HID = new Guid("4D1E55B2-F16F-11CF-88CB-001111000030");
    const uint FILTER_DEVICE_INTERFACE = 0;
    const uint ACTION_ARRIVAL = 0;
    const uint ACTION_REMOVAL = 1;

    // CM_NOTIFY_FILTER: four DWORDs, then a union whose largest member is WCHAR[200].
    [StructLayout(LayoutKind.Explicit, Size = 416)]
    struct Filter
    {
        [FieldOffset(0)] public uint cbSize;
        [FieldOffset(4)] public uint Flags;
        [FieldOffset(8)] public uint FilterType;
        [FieldOffset(12)] public uint Reserved;
        [FieldOffset(16)] public Guid ClassGuid;
    }

    [UnmanagedFunctionPointer(CallingConvention.Winapi)]
    delegate uint Callback(IntPtr notify, IntPtr context, uint action, IntPtr eventData, uint eventDataSize);

    [DllImport("cfgmgr32.dll")]
    static extern uint CM_Register_Notification(ref Filter filter, IntPtr context, Callback callback, out IntPtr handle);

    [DllImport("cfgmgr32.dll")]
    static extern uint CM_Unregister_Notification(IntPtr handle);

    static readonly object Lock = new object();
    static Callback keepAlive; // the callback must not be collected while Windows holds it

    static uint OnChange(IntPtr notify, IntPtr context, uint action, IntPtr eventData, uint eventDataSize)
    {
        if (action != ACTION_ARRIVAL && action != ACTION_REMOVAL) return 0;
        string path = "";
        try
        {
            // CM_NOTIFY_EVENT_DATA: FilterType, Reserved, ClassGuid, then the device path
            if (eventData != IntPtr.Zero && eventDataSize > 24) path = Marshal.PtrToStringUni(new IntPtr(eventData.ToInt64() + 24));
        }
        catch (Exception) { }
        lock (Lock)
        {
            Console.Out.WriteLine((action == ACTION_ARRIVAL ? "arrival " : "removal ") + path);
            Console.Out.Flush();
        }
        return 0;
    }

    static int Main()
    {
        var filter = new Filter();
        filter.cbSize = 416;
        filter.FilterType = FILTER_DEVICE_INTERFACE;
        filter.ClassGuid = HID;
        keepAlive = OnChange;
        IntPtr handle;
        uint result = CM_Register_Notification(ref filter, IntPtr.Zero, keepAlive, out handle);
        if (result != 0)
        {
            Console.Error.WriteLine("CM_Register_Notification failed: " + result);
            return 2;
        }
        Console.Out.WriteLine("ready");
        Console.Out.Flush();
        try { Console.In.ReadToEnd(); } catch (Exception) { } // until the app closes our input
        CM_Unregister_Notification(handle);
        GC.KeepAlive(keepAlive);
        return 0;
    }
}
