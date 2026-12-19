import { T, useGT } from "gt-react";

import { configuredHostedAppUrl } from "../../hostedPairing";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { QRCodeSvg } from "../ui/qr-code";
import { SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function MobileAppSettingsRow() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const url = configuredHostedAppUrl();
  return (
    <SettingsRow
      {...searchableSetting("mobile-app")}
      description={gt`Connect to your server from your phone or tablet.`}
      control={
        <Popover>
          <PopoverTrigger render={<Button size="sm" variant="outline" />}>
            <T>Show QR code</T>
          </PopoverTrigger>
          <PopoverPopup align="end">
            <div className="flex flex-col items-center gap-3">
              <PopoverTitle>
                <T>Lathe web app</T>
              </PopoverTitle>
              <p className="text-xs text-muted-foreground">
                <T>Scan with your phone camera.</T>
              </p>
              <div className="rounded-lg bg-white p-1.5">
                <QRCodeSvg
                  value={url}
                  size={128}
                  level="M"
                  marginSize={1}
                  title={gt`Lathe web app`}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                render={<a href={url} target="_blank" rel="noreferrer noopener" />}
              >
                <T>Open in browser</T>
              </Button>
            </div>
          </PopoverPopup>
        </Popover>
      }
    />
  );
}
