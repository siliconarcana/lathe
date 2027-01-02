# Maintenance, power, and diagnostics

Control how aggressively Lathe runs background checks, keep your computer awake while agents work, inspect server health, and analyze local trace files.

## Background activity and power

Configure under **Settings → Maintenance** (per environment):

- **Background activity**: Choose **Balanced**, **Performance**, or **Battery saver**—or expand **Advanced** to customize pausing on host lock / low-power / battery, **Git fetch interval**, and provider health check intervals.
- **Keep awake while agents work**: Prevents the host OS from sleeping while an agent turn or background agent is running, or while a pull request watch waits on running checks to resume its thread.
- **Continue threads after restarts**: Automatically resumes supported active threads after an update, crash, or reboot ([details](./updating.md#continue-threads-after-restarts)).
- **Provider update checks**: Enables checking for newer provider CLIs and updated model catalogs.
- **Artifacts and logs / Delete now**: Manage disk cleanup ([Storage cleanup](./project-settings.md#storage-cleanup)) and database compaction ([Reclaim database space](./background-service.md#reclaim-database-space)).

## Diagnostics view

Open **Settings → Maintenance → Diagnostics** (select an environment) to inspect:

- Live server logs and recent failures
- Trace spans and CPU/memory resource history
- Running child processes (with controls to signal or stop them)
- **OpenTelemetry export** (OTLP HTTP endpoints; see [Export diagnostics](./telemetry.md#export-diagnostics-to-your-own-opentelemetry-receiver))

On mobile, startup crashes from the last 7 days are recorded under **Settings → Diagnostics** for bug reports.

## A network drive is not responding

On macOS and Linux, if a project is on a network drive (NFS, SMB, sshfs) and the drive stops answering, its threads fail with "The network drive at … is not responding" and its files cannot be opened. The rest of Lathe keeps working. Lathe keeps trying the drive and picks it up again once it answers, so there is no need to restart the server.

To check the drive yourself, list one of its folders in a terminal on that machine. If the command hangs, reconnect or remount the drive. Changes on a network drive can take a few seconds to show in Lathe, or longer in large folders.

## Inspect local trace files (`lathe trace`)

Summarize latency, rates, interrupts, and failures from the server's rotated trace files directly from the host terminal:

```sh
lathe trace summary                    # Top 25 busiest spans
lathe trace summary --since 30m        # Spans ended in the last 30 minutes
lathe trace summary --since 2h --limit 50
```

Pass `--base-dir <path>` (or set `LATHE_HOME`) for a non-default data directory.
