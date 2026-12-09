// "Start with Windows" for the Microsoft Store copy of Battery Hub. A Store (MSIX) app can't use the
// registry Run key: its registry writes stay inside the package. It declares a startup task in its
// manifest instead (packaging/store/AppxManifest.xml), and this helper turns that task on or off.
//
//   startup-task.exe <TaskId> state | enable | disable
//
// Prints the task's state afterwards (Disabled, DisabledByUser, Enabled, DisabledByPolicy,
// EnabledByPolicy) and exits 0, or prints the error and exits 1. It only works when started by the
// packaged app (it then runs with the package's identity); run on its own it exits 1.
using System;
using System.Threading;
using Windows.ApplicationModel;
using Windows.Foundation;

static class StartupTaskHelper
{
    // Waits for a WinRT call without System.Runtime.WindowsRuntime (see BleBatteries.cs).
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

    static int Main(string[] args)
    {
        if (args.Length != 2)
        {
            Console.WriteLine("usage: startup-task.exe <TaskId> state|enable|disable");
            return 2;
        }
        try
        {
            StartupTask task = Wait(StartupTask.GetAsync(args[0]), 5000);
            switch (args[1])
            {
                case "enable":
                    // Turned off by the person in Task Manager or Settings > Apps > Startup: only they
                    // can turn it back on there, and asking returns that state unchanged.
                    if (task.State == StartupTaskState.Disabled) Wait(task.RequestEnableAsync(), 5000);
                    break;
                case "disable":
                    if (task.State == StartupTaskState.Enabled) task.Disable();
                    break;
                case "state":
                    break;
                default:
                    Console.WriteLine("unknown action " + args[1]);
                    return 2;
            }
            Console.WriteLine(task.State.ToString());
            return 0;
        }
        catch (Exception e)
        {
            Console.WriteLine("error: " + e.Message);
            return 1;
        }
    }
}
