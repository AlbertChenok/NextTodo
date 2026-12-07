import { Tooltip } from "radix-ui";
import { type ReactNode, useState } from "react";
import { Failures } from "./failures";
import { FeedbackProvider, RootContext, SafeAreaContext } from "./feedback";

/** The app's outer element, which panels and dialogs open inside so that its layout styles apply.
 * `outside`: the app has been opened from outside, to quick add or to a task; dialogs make way. */
export function Root({ className, outside = false, children }: { className: string; outside?: boolean; children: ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [safe, setSafe] = useState<HTMLDivElement | null>(null);
  return (
    <div ref={setEl} className={className}>
      <div ref={setSafe} className="safe-area" />
      <RootContext value={el}>
        <SafeAreaContext value={safe}>
          <Tooltip.Provider delayDuration={500}>
            <FeedbackProvider outside={outside}>
              <Failures />
              {children}
            </FeedbackProvider>
          </Tooltip.Provider>
        </SafeAreaContext>
      </RootContext>
    </div>
  );
}
