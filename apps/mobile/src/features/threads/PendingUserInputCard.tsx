import { projectPanelPath } from "@lathe/client-runtime/project-entry-path";
import { Button } from "../../components/ui/Button";
import { QuestionAttachments } from "./QuestionAttachments";
import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@lathe/contracts/baseSchemas";
import type { ThreadUserInputQuestion } from "@lathe/client-runtime/state/thread-requests";
import {
  markdownFieldsDirection,
  markdownProseDirection,
  textDirection,
  type TextDirection,
} from "@lathe/shared/textDirection";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, plural, part } from "gt-react-native";
import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, View, type LayoutChangeEvent } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  type DerivedValue,
  type SharedValue,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { ControlPill } from "../../components/ui/ControlPill";
import {
  hasDistantOptions,
  isAtQuestionOptions,
  questionMarkdown,
  questionOptionParts,
} from "@lathe/client-runtime/state/question-presentation";
import { cn } from "../../lib/cn";
import { resolveMarkdownLinkPresentation } from "../../lib/markdownLinks";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import {
  fileRoutePathSegments,
  resolveFileLinkPath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { appAtomRegistry } from "../../state/atom-registry";
import { useLiveThreadLinkLabels } from "./useLiveThreadLinkLabels";
import { serverEnvironment } from "../../state/server";
import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@lathe/client-runtime/state/pending-user-input";
import type { PendingUserInput } from "@lathe/client-runtime/work-log/thread-feed";
import { OptionPreview } from "./OptionPreview";
import { deriveQuestionTextMaxHeight } from "./pendingUserInputLayout";

export interface PendingUserInputCardProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly canOperateThread: boolean;
  readonly pendingUserInput: PendingUserInput;
  readonly maxHeight: DerivedValue<number>;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onStopThread?: () => void;
  readonly cardProgress: SharedValue<number>;
  readonly cardCoverage: SharedValue<number>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly onInputFocusChange?: (focused: boolean) => void;
  readonly drafts: Record<string, PendingUserInputDraftAnswer>;
  readonly answers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly onSelectOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmit: () => Promise<unknown>;
  readonly onDismiss: () => Promise<unknown>;
}

function proseDirectionStyle(text: string, setDirection: TextDirection | undefined) {
  const direction = textDirection(text);
  return {
    ...(direction ? { direction, writingDirection: direction } : null),
    textAlign: (direction === "rtl") === (setDirection === "rtl") ? "left" : "right",
  } as const;
}

function QuestionText(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
  readonly setDirection: TextDirection | undefined;
  readonly preserveSoftBreaks?: boolean;
  readonly literalFilePaths?: boolean;
}) {
  const styles = useMarkdownPreviewStyles();
  const markdown = useLiveThreadLinkLabels(props.markdown, props.environmentId);
  const navigation = useNavigation();
  const openPullRequest = useOpenPullRequest();
  const openLink = (href: string) => {
    const link = resolveMarkdownLinkPresentation(href);
    if (link.kind !== "file") {
      void openPullRequest(href);
      return;
    }
    const path = resolveFileLinkPath(
      props.workspaceRoot,
      link.path,
      appAtomRegistry.get(serverEnvironment.configValueAtom(props.environmentId))?.homeDirectory,
    );
    if (path === null) return;
    navigation.navigate("ThreadFile", {
      environmentId: String(props.environmentId),
      threadId: String(props.threadId),
      path: fileRoutePathSegments(
        projectPanelPath(resolveWorkspaceRelativeFilePath(props.workspaceRoot, path) ?? path),
      ),
      ...(link.line ? { line: String(link.line) } : {}),
    });
  };
  return (
    <SelectableMarkdownText
      markdown={markdown}
      textStyle={{ ...styles.nativeTextStyle, wrapCodeBlocks: true }}
      writingDirection={markdownProseDirection(markdown)}
      // Android's renderer aligns relative to each paragraph's direction.
      textAlign={
        Platform.OS === "android" ? undefined : props.setDirection === "rtl" ? "right" : "left"
      }
      onLinkPress={openLink}
      preserveSoftBreaks={props.preserveSoftBreaks}
      literalFilePaths={props.literalFilePaths ?? false}
    />
  );
}

function OptionText({ text }: { text: string }) {
  return questionOptionParts(text).map((part) =>
    part.code ? (
      <Text key={part.offset} className="bg-md-code-bg font-mono text-sm text-md-code-text">
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );
}

function QuestionLayout(props: {
  readonly text: ReactNode;
  readonly onPosition: (question: number, answers: number) => void;
  readonly cardMaxHeight: DerivedValue<number>;
  readonly footerHeight: SharedValue<number>;
  readonly hasNext: boolean;
  readonly children: ReactNode;
}) {
  const { cardMaxHeight, footerHeight, hasNext } = props;
  const top = useRef(0);
  const answersTop = useRef(0);
  const answersHeight = useSharedValue(0);
  const textStyle = useAnimatedStyle(() => ({
    maxHeight: deriveQuestionTextMaxHeight({
      cardMaxHeight: cardMaxHeight.value,
      footerHeight: footerHeight.value,
      answersHeight: answersHeight.value,
      hasNext,
    }),
  }));
  return (
    <View
      className="gap-2 pt-1"
      onLayout={(event) => {
        top.current = event.nativeEvent.layout.y;
        props.onPosition(top.current, answersTop.current);
      }}
    >
      <Animated.ScrollView
        bounces={false}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        style={[{ flexGrow: 0 }, textStyle]}
      >
        {props.text}
      </Animated.ScrollView>
      <View
        className="gap-2"
        onLayout={(event) => {
          answersHeight.set(event.nativeEvent.layout.height);
          answersTop.current = event.nativeEvent.layout.y;
          props.onPosition(top.current, answersTop.current);
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

export function PendingUserInputCard(props: PendingUserInputCardProps) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const count = props.pendingUserInput.questions.length;
  const single = count === 1 ? props.pendingUserInput.questions[0] : undefined;
  const pinnedTitle =
    single && single.header.trim() !== single.question.trim() && single.header.length <= 48
      ? single.header.trim()
      : "";
  const canJump = single && hasDistantOptions(single);
  const questionCount = gt`${plural({ count }, { one: part`${{ count }} question`, other: part`${{ count }} questions` })}`;
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const questionTop = useRef(0);
  const optionsTop = useRef(0);
  const [atOptions, setAtOptions] = useState(false);
  const canRespond = props.pendingUserInput.responseCapability !== "not_resumable";
  const isResponding = props.respondingUserInputId === props.pendingUserInput.requestId;
  const responseDisabled = !canRespond || isResponding;
  const setDirection = markdownFieldsDirection(
    props.pendingUserInput.questions.flatMap((question) => [
      question.header,
      question.question,
      ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
    ]),
  );

  const { cardCoverage, cardProgress, maxHeight } = props;
  const barHeightRef = useRef(0);
  const cardHeightRef = useRef(0);
  const cardHeight = useSharedValue(0);
  const footerHeight = useSharedValue(0);
  const notifyCoverage = () => {
    // The card resizes with the keyboard every frame, so easing each sample would leave the
    // feed inset and floating controls trailing it.
    cardCoverage.set(Math.max(0, cardHeightRef.current - barHeightRef.current));
  };
  const handleBarLayout = (event: LayoutChangeEvent) => {
    barHeightRef.current = event.nativeEvent.layout.height;
    notifyCoverage();
  };
  const handleCardLayout = (event: LayoutChangeEvent) => {
    cardHeightRef.current = event.nativeEvent.layout.height;
    cardHeight.set(event.nativeEvent.layout.height);
    notifyCoverage();
  };
  const cardAnimatedStyle = useAnimatedStyle(() => {
    const progress = cardProgress.value;
    const travel = Platform.OS === "android" ? cardCoverage.value : cardHeight.value;
    return {
      maxHeight: maxHeight.value,
      opacity:
        Platform.OS === "android"
          ? Math.min(1, (progress * cardHeight.value) / Math.max(1, cardHeight.value - travel))
          : 1,
      transform: [{ translateY: (1 - progress) * travel }],
    };
  });
  // Android hit-tests inside the parent; its height is also the space the card takes below the feed.
  const androidBoundsStyle = useAnimatedStyle(() => ({
    paddingTop: cardCoverage.value * cardProgress.value,
  }));
  const overlayHeightStyle = useAnimatedStyle(() => ({ height: maxHeight.value }));

  const stopButton = (compact: boolean) =>
    props.onStopThread ? (
      <ControlPill
        accessibilityLabel={gt({ context: "verb, stops the thread" })`Stop`}
        icon="stop.fill"
        iconNode={
          compact ? (
            <SymbolView name="stop.fill" size={13} tintColorClassName="accent-danger-foreground" />
          ) : undefined
        }
        variant="danger"
        className={compact ? "bg-transparent" : undefined}
        disabled={!props.canOperateThread}
        onPress={props.onStopThread}
      />
    ) : null;
  const bar = (
    <View
      onLayout={handleBarLayout}
      pointerEvents={props.collapsed ? "auto" : "none"}
      accessibilityElementsHidden={!props.collapsed}
      importantForAccessibility={props.collapsed ? "auto" : "no-hide-descendants"}
      className="flex-row items-center justify-center gap-2"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`Expand user input, ${{ count }} question`,
            other: part`Expand user input, ${{ count }} questions`,
          },
        )}`}
        onPress={props.onToggleCollapsed}
        className="min-h-[44px] shrink justify-center active:opacity-70"
      >
        <Chip glass colorScheme={colorScheme} label={questionCount} trailingIcon="chevron.up" />
      </Pressable>
      {stopButton(true)}
    </View>
  );
  const card = (
    <Animated.View
      onLayout={handleCardLayout}
      pointerEvents={props.collapsed ? "none" : "auto"}
      accessibilityElementsHidden={props.collapsed}
      importantForAccessibility={props.collapsed ? "no-hide-descendants" : "auto"}
      className="overflow-hidden gap-2.5 rounded-[20px] border border-border bg-card-alt p-4"
      style={cardAnimatedStyle}
    >
      {pinnedTitle || canJump ? (
        <View className="flex-row items-center gap-2 border-b border-border pb-2">
          <SymbolView
            name="questionmark.bubble"
            accessible={false}
            size={21}
            tintColorClassName="accent-primary-text"
          />
          <Text
            accessibilityRole="header"
            textRole="title"
            className="min-w-0 flex-1 font-lathe-bold"
            style={proseDirectionStyle(pinnedTitle, setDirection)}
          >
            {pinnedTitle || questionCount}
          </Text>
          {canJump ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-[44px] min-w-[44px] flex-row items-center justify-end gap-1 active:opacity-70"
              onPress={() =>
                scroll.current?.scrollTo({
                  y: atOptions ? 0 : questionTop.current + optionsTop.current,
                  animated: true,
                })
              }
            >
              <Text textRole="footnote" className="font-lathe-semibold text-primary-text">
                {atOptions ? gt`Back` : <T>Options</T>}
              </Text>
              <SymbolView
                name={atOptions ? "arrow.up" : "arrow.down"}
                size={15}
                tintColorClassName="accent-primary-text"
              />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <ScrollView
        ref={scroll}
        onScroll={
          canJump
            ? ({ nativeEvent }) => {
                const { contentOffset, layoutMeasurement, contentSize } = nativeEvent;
                setAtOptions(
                  isAtQuestionOptions({
                    scrollTop: contentOffset.y,
                    optionsFromTop: questionTop.current + optionsTop.current - contentOffset.y,
                    height: layoutMeasurement.height,
                    contentHeight: contentSize.height,
                  }),
                );
              }
            : undefined
        }
        scrollEventThrottle={100}
        bounces={false}
        className="min-h-0"
        contentContainerClassName="gap-2.5 pb-1"
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator
        style={{ flexShrink: 1 }}
      >
        {!canRespond ? (
          <Text className="font-sans text-sm leading-5 text-foreground-muted">
            <T>
              The provider process for this request is no longer available. Interrupt or restart the
              run to continue.
            </T>
          </Text>
        ) : null}
        {props.pendingUserInput.leadIn ? (
          // Fork: the agent's reasoning right before it asked, as plain text
          // like the feed's thought previews.
          <Text className="font-sans text-sm italic leading-5 text-foreground-muted">
            {props.pendingUserInput.leadIn.replace(/(\*\*|__)(.+?)\1/gu, "$2")}
          </Text>
        ) : null}
        {props.pendingUserInput.questions.map((question, index) => {
          const draft = props.drafts[question.id];
          return (
            <QuestionLayout
              key={question.id}
              cardMaxHeight={maxHeight}
              footerHeight={footerHeight}
              hasNext={index < count - 1}
              text={
                <>
                  {!pinnedTitle &&
                  question.header.trim() &&
                  question.header.trim() !== question.question.trim() ? (
                    <Text
                      accessibilityRole="header"
                      textRole="headline"
                      className="font-lathe-bold"
                      style={proseDirectionStyle(question.header, setDirection)}
                    >
                      {question.header}
                    </Text>
                  ) : null}
                  <QuestionText
                    markdown={questionMarkdown(question.question)}
                    literalFilePaths
                    environmentId={props.environmentId}
                    threadId={props.threadId}
                    workspaceRoot={props.workspaceRoot}
                    setDirection={setDirection}
                    preserveSoftBreaks
                  />
                </>
              }
              onPosition={(top, answers) => {
                if (canJump) {
                  questionTop.current = top;
                  optionsTop.current = answers;
                }
              }}
            >
              {question.options.length > 0 ? (
                <View className="gap-2">
                  {question.multiSelect ? (
                    <Text textRole="footnote" className="text-foreground-secondary">
                      <T>Select all that apply</T>
                    </Text>
                  ) : null}
                  {question.options.map((option) => {
                    const optionValue = option.value ?? option.label.trim();
                    const selected = isPendingUserInputOptionSelected(question, draft, optionValue);
                    const description =
                      option.description !== option.label ? option.description : undefined;
                    return (
                      <View
                        key={optionValue}
                        className={cn(
                          "overflow-hidden rounded-2xl border",
                          selected
                            ? "border-primary-text bg-primary/10"
                            : "border-border bg-grouped-card",
                        )}
                      >
                        <Pressable
                          accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                          accessibilityState={{ checked: selected, disabled: responseDisabled }}
                          disabled={responseDisabled}
                          className={cn(
                            "min-h-14 flex-row items-start gap-3 p-3 active:bg-subtle",
                            responseDisabled && "opacity-45",
                          )}
                          onPress={() =>
                            props.onSelectOption(
                              props.pendingUserInput.requestId,
                              question,
                              optionValue,
                            )
                          }
                        >
                          <View
                            accessibilityElementsHidden
                            importantForAccessibility="no-hide-descendants"
                            className={cn(
                              "mt-0.5 size-5 items-center justify-center border",
                              question.multiSelect ? "rounded-md" : "rounded-full",
                              selected
                                ? "border-primary bg-primary"
                                : "border-foreground-secondary",
                            )}
                          >
                            {selected ? (
                              question.multiSelect ? (
                                <SymbolView
                                  name="checkmark"
                                  size={14}
                                  tintColorClassName="accent-primary-foreground"
                                  weight="bold"
                                />
                              ) : (
                                <View className="size-2 rounded-full bg-primary-foreground" />
                              )
                            ) : null}
                          </View>
                          <View className="min-w-0 flex-1 gap-1">
                            <Text
                              textRole="body"
                              className="font-lathe-semibold"
                              style={proseDirectionStyle(option.label, setDirection)}
                            >
                              <OptionText text={option.label} />
                            </Text>
                            {description ? (
                              <Text
                                textRole="footnote"
                                className="text-foreground-secondary"
                                style={proseDirectionStyle(description, setDirection)}
                              >
                                <OptionText text={description} />
                              </Text>
                            ) : null}
                          </View>
                        </Pressable>
                        {option.preview ? (
                          <View className="px-3.5">
                            <OptionPreview
                              preview={option.preview}
                              renderMarkdown={(markdown) => (
                                <QuestionText
                                  markdown={markdown}
                                  environmentId={props.environmentId}
                                  threadId={props.threadId}
                                  workspaceRoot={props.workspaceRoot}
                                  setDirection={setDirection}
                                  preserveSoftBreaks
                                />
                              )}
                            />
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {question.allowCustomAnswer !== false ? (
                <QuestionAttachments
                  key={`${props.pendingUserInput.requestId}:${question.id}`}
                  requestId={props.pendingUserInput.requestId}
                  question={question}
                  questions={props.pendingUserInput.questions}
                  disabled={responseDisabled}
                  value={draft?.customAnswer ?? ""}
                  onChangeText={(value) =>
                    props.onChangeCustomAnswer(props.pendingUserInput.requestId, question.id, value)
                  }
                  onInputFocusChange={props.onInputFocusChange}
                />
              ) : null}
            </QuestionLayout>
          );
        })}
      </ScrollView>
      <View
        className="gap-2.5 border-t border-border pt-2.5"
        onLayout={(event) => footerHeight.set(event.nativeEvent.layout.height)}
      >
        <View className="flex-row items-center gap-3">
          <ControlPill
            accessibilityLabel={gt`Collapse user input`}
            icon="chevron.down"
            onPress={props.onToggleCollapsed}
          />
          <View className="min-w-0 flex-1">
            <Button
              label={count === 1 ? gt`Submit answer` : gt`Submit answers`}
              fullWidth
              tone={props.answers ? "primary" : "secondary"}
              disabled={!props.canOperateThread || responseDisabled || props.answers === null}
              onPress={() => void props.onSubmit()}
            />
          </View>
          {stopButton(false)}
        </View>
        {props.pendingUserInput.dismissible ? (
          <Button
            label={gt`Dismiss without answering`}
            tone="text"
            disabled={isResponding}
            onPress={() => void props.onDismiss()}
          />
        ) : null}
        {!props.canOperateThread ? (
          <Text className="font-sans text-xs text-foreground-tertiary">
            <T>This connection cannot submit answers.</T>
          </Text>
        ) : null}
      </View>
    </Animated.View>
  );
  return (
    <Animated.View
      className="relative"
      style={Platform.OS === "android" ? androidBoundsStyle : undefined}
      onLayout={props.onLayout}
    >
      {bar}
      <Animated.View
        pointerEvents={props.collapsed ? "none" : "box-none"}
        className="absolute inset-x-0 bottom-0 justify-end overflow-hidden"
        style={overlayHeightStyle}
      >
        {card}
      </Animated.View>
    </Animated.View>
  );
}
