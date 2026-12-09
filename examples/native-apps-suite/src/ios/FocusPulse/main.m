/*
 * FocusPulse: clean-room iOS ARM64 UIKit focus timer & session tracker
 * built with zipp-ios's built-in Objective-C/ARM64 compiler for SoftN.
 */
#import <UIKit/UIKit.h>
#include <stdio.h>

static NSString *const kCompletedKey = @"focus_pulse_completed";

@interface FocusPulseViewController : UIViewController
@end

@implementation FocusPulseViewController {
    UIView *_header;
    UILabel *_headerTitle;
    UILabel *_headerSub;

    UIView *_timerCard;
    UILabel *_modeBadge;
    UILabel *_clockLabel;
    UIButton *_btnPreset25;
    UIButton *_btnPreset15;
    UIButton *_btnPreset5;
    UIButton *_btnStart;
    UIButton *_btnReset;
    UIButton *_btnPlusMin;

    UIView *_goalCard;
    UILabel *_goalLabel;
    UIView *_goalTrack;
    UIView *_goalFill;
    UIButton *_btnLogSession;

    UIView *_tasksCard;
    UILabel *_tasksTitle;
    UIButton *_taskBtns[3];
    BOOL _taskDone[3];

    NSInteger _presetSeconds;
    NSInteger _remainingSeconds;
    NSInteger _completedSessions;
    BOOL _running;
    NSTimer *_timer;
}

- (UIButton *)pillButton:(NSString *)title bg:(UIColor *)bg fg:(UIColor *)fg fontSize:(CGFloat)sz action:(SEL)action {
    UIButton *b = [UIButton buttonWithType:UIButtonTypeCustom];
    [b setTitle:title forState:UIControlStateNormal];
    [b setTitleColor:fg forState:UIControlStateNormal];
    b.titleLabel.font = [UIFont systemFontOfSize:sz weight:UIFontWeightSemibold];
    b.backgroundColor = bg;
    [b addTarget:self action:action forControlEvents:UIControlEventTouchUpInside];
    return b;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    UIView *root = self.view;
    root.backgroundColor = [UIColor colorWithRed:0.05 green:0.08 blue:0.14 alpha:1.0];

    _presetSeconds = 25 * 60;
    _remainingSeconds = _presetSeconds;
    _completedSessions = [[NSUserDefaults standardUserDefaults] integerForKey:kCompletedKey];
    if (_completedSessions <= 0) {
        _completedSessions = 2;
    }
    _taskDone[0] = YES;
    _taskDone[1] = NO;
    _taskDone[2] = NO;

    _header = [[UIView alloc] init];
    _header.backgroundColor = [UIColor colorWithRed:0.09 green:0.13 blue:0.23 alpha:1.0];
    [root addSubview:_header];

    _headerTitle = [[UILabel alloc] init];
    _headerTitle.text = @"Focus Pulse";
    _headerTitle.font = [UIFont boldSystemFontOfSize:22];
    _headerTitle.textColor = [UIColor whiteColor];
    [_header addSubview:_headerTitle];

    _headerSub = [[UILabel alloc] init];
    _headerSub.text = @"iOS ARM64 · UIKit + NSTimer + NSUserDefaults";
    _headerSub.font = [UIFont systemFontOfSize:11];
    _headerSub.textColor = [UIColor colorWithRed:0.58 green:0.65 blue:0.78 alpha:1.0];
    [_header addSubview:_headerSub];

    /* Timer Card */
    _timerCard = [[UIView alloc] init];
    _timerCard.backgroundColor = [UIColor colorWithRed:0.11 green:0.16 blue:0.27 alpha:1.0];
    [root addSubview:_timerCard];

    _modeBadge = [[UILabel alloc] init];
    _modeBadge.font = [UIFont systemFontOfSize:12 weight:UIFontWeightSemibold];
    _modeBadge.textColor = [UIColor colorWithRed:0.20 green:0.83 blue:0.60 alpha:1.0];
    _modeBadge.textAlignment = NSTextAlignmentCenter;
    [_timerCard addSubview:_modeBadge];

    _clockLabel = [[UILabel alloc] init];
    _clockLabel.font = [UIFont systemFontOfSize:56 weight:UIFontWeightBold];
    _clockLabel.textColor = [UIColor whiteColor];
    _clockLabel.textAlignment = NSTextAlignmentCenter;
    [_timerCard addSubview:_clockLabel];

    UIColor *slate = [UIColor colorWithRed:0.18 green:0.24 blue:0.36 alpha:1.0];
    _btnPreset25 = [self pillButton:@"25m Focus" bg:slate fg:[UIColor whiteColor] fontSize:13 action:@selector(pick25)];
    _btnPreset15 = [self pillButton:@"15m Sprint" bg:slate fg:[UIColor whiteColor] fontSize:13 action:@selector(pick15)];
    _btnPreset5  = [self pillButton:@"5m Break" bg:slate fg:[UIColor whiteColor] fontSize:13 action:@selector(pick5)];
    [_timerCard addSubview:_btnPreset25];
    [_timerCard addSubview:_btnPreset15];
    [_timerCard addSubview:_btnPreset5];

    _btnStart = [self pillButton:@"Start"
                              bg:[UIColor colorWithRed:0.06 green:0.72 blue:0.50 alpha:1.0]
                              fg:[UIColor whiteColor]
                        fontSize:16
                          action:@selector(toggleStart)];
    _btnReset = [self pillButton:@"Reset" bg:slate fg:[UIColor whiteColor] fontSize:15 action:@selector(resetTimer)];
    _btnPlusMin = [self pillButton:@"+1m"
                                bg:[UIColor colorWithRed:0.15 green:0.39 blue:0.92 alpha:1.0]
                                fg:[UIColor whiteColor]
                          fontSize:15
                            action:@selector(addMinute)];
    [_timerCard addSubview:_btnStart];
    [_timerCard addSubview:_btnReset];
    [_timerCard addSubview:_btnPlusMin];

    /* Daily Goal Card */
    _goalCard = [[UIView alloc] init];
    _goalCard.backgroundColor = [UIColor colorWithRed:0.11 green:0.16 blue:0.27 alpha:1.0];
    [root addSubview:_goalCard];

    _goalLabel = [[UILabel alloc] init];
    _goalLabel.font = [UIFont systemFontOfSize:13 weight:UIFontWeightSemibold];
    _goalLabel.textColor = [UIColor whiteColor];
    [_goalCard addSubview:_goalLabel];

    _goalTrack = [[UIView alloc] init];
    _goalTrack.backgroundColor = [UIColor colorWithRed:0.19 green:0.25 blue:0.37 alpha:1.0];
    [_goalCard addSubview:_goalTrack];

    _goalFill = [[UIView alloc] init];
    _goalFill.backgroundColor = [UIColor colorWithRed:0.20 green:0.83 blue:0.60 alpha:1.0];
    [_goalTrack addSubview:_goalFill];

    _btnLogSession = [self pillButton:@"+ Complete Session"
                                   bg:[UIColor colorWithRed:0.15 green:0.39 blue:0.92 alpha:1.0]
                                   fg:[UIColor whiteColor]
                             fontSize:13
                               action:@selector(completeSession)];
    [_goalCard addSubview:_btnLogSession];

    /* Focus Checklist Card */
    _tasksCard = [[UIView alloc] init];
    _tasksCard.backgroundColor = [UIColor colorWithRed:0.11 green:0.16 blue:0.27 alpha:1.0];
    [root addSubview:_tasksCard];

    _tasksTitle = [[UILabel alloc] init];
    _tasksTitle.text = @"SESSION CHECKLIST";
    _tasksTitle.font = [UIFont systemFontOfSize:11 weight:UIFontWeightSemibold];
    _tasksTitle.textColor = [UIColor colorWithRed:0.58 green:0.65 blue:0.78 alpha:1.0];
    [_tasksCard addSubview:_tasksTitle];

    SEL taskSels[3] = { @selector(toggleTask0), @selector(toggleTask1), @selector(toggleTask2) };
    for (int i = 0; i < 3; i++) {
        _taskBtns[i] = [self pillButton:@"" bg:slate fg:[UIColor whiteColor] fontSize:13 action:taskSels[i]];
        [_tasksCard addSubview:_taskBtns[i]];
    }

    [self refreshUi];
}

- (void)viewDidLayoutSubviews {
    [super viewDidLayoutSubviews];
    CGFloat w = self.view.bounds.size.width;
    CGFloat pad = 16;
    CGFloat inner = w - pad * 2;

    _header.frame = CGRectMake(0, 0, w, 92);
    _headerTitle.frame = CGRectMake(pad, 40, inner, 26);
    _headerSub.frame = CGRectMake(pad, 68, inner, 16);

    CGFloat y = 106;
    _timerCard.frame = CGRectMake(pad, y, inner, 214);
    CGFloat cw = inner - 24;
    _modeBadge.frame = CGRectMake(12, 12, cw, 18);
    _clockLabel.frame = CGRectMake(12, 34, cw, 68);

    CGFloat pw = (cw - 16) / 3.0;
    _btnPreset25.frame = CGRectMake(12, 110, pw, 36);
    _btnPreset15.frame = CGRectMake(12 + pw + 8, 110, pw, 36);
    _btnPreset5.frame  = CGRectMake(12 + (pw + 8) * 2, 110, pw, 36);

    CGFloat startW = cw * 0.48;
    CGFloat smallW = (cw - startW - 16) / 2.0;
    _btnStart.frame   = CGRectMake(12, 158, startW, 42);
    _btnReset.frame   = CGRectMake(12 + startW + 8, 158, smallW, 42);
    _btnPlusMin.frame = CGRectMake(12 + startW + 8 + smallW + 8, 158, smallW, 42);

    y += 228;
    _goalCard.frame = CGRectMake(pad, y, inner, 108);
    _goalLabel.frame = CGRectMake(12, 12, cw, 20);
    _goalTrack.frame = CGRectMake(12, 40, cw, 12);
    CGFloat ratio = (CGFloat)_completedSessions / 6.0;
    if (ratio > 1.0) ratio = 1.0;
    _goalFill.frame = CGRectMake(0, 0, cw * ratio, 12);
    _btnLogSession.frame = CGRectMake(12, 62, cw, 34);

    y += 122;
    _tasksCard.frame = CGRectMake(pad, y, inner, 168);
    _tasksTitle.frame = CGRectMake(12, 10, cw, 16);
    for (int i = 0; i < 3; i++) {
        _taskBtns[i].frame = CGRectMake(12, 32 + i * 42, cw, 36);
    }
}

- (void)refreshUi {
    NSInteger mins = _remainingSeconds / 60;
    NSInteger secs = _remainingSeconds % 60;
    _clockLabel.text = [NSString stringWithFormat:@"%02ld:%02ld", (long)mins, (long)secs];

    NSString *modeName = _presetSeconds == 25 * 60 ? @"DEEP FOCUS"
                       : _presetSeconds == 15 * 60 ? @"SPRINT"
                                                   : @"SHORT BREAK";
    _modeBadge.text = [NSString stringWithFormat:@"%@ · %@", modeName, _running ? @"RUNNING" : @"READY"];

    UIColor *activeBlue = [UIColor colorWithRed:0.15 green:0.39 blue:0.92 alpha:1.0];
    UIColor *idleSlate  = [UIColor colorWithRed:0.18 green:0.24 blue:0.36 alpha:1.0];
    _btnPreset25.backgroundColor = _presetSeconds == 25 * 60 ? activeBlue : idleSlate;
    _btnPreset15.backgroundColor = _presetSeconds == 15 * 60 ? activeBlue : idleSlate;
    _btnPreset5.backgroundColor  = _presetSeconds == 5 * 60  ? activeBlue : idleSlate;

    [_btnStart setTitle:_running ? @"Pause" : @"Start" forState:UIControlStateNormal];
    _btnStart.backgroundColor = _running
        ? [UIColor colorWithRed:0.85 green:0.47 blue:0.02 alpha:1.0]
        : [UIColor colorWithRed:0.06 green:0.72 blue:0.50 alpha:1.0];

    _goalLabel.text = [NSString stringWithFormat:@"Daily Goal: %ld / 6 focus sessions", (long)_completedSessions];
    CGFloat trackW = _goalTrack.bounds.size.width;
    if (trackW > 0) {
        CGFloat ratio = (CGFloat)_completedSessions / 6.0;
        if (ratio > 1.0) ratio = 1.0;
        _goalFill.frame = CGRectMake(0, 0, trackW * ratio, 12);
    }

    NSString *labels[3] = {
        @"Plan sprint milestones",
        @"Review sandbox PR diff",
        @"Verify mobile preview"
    };
    UIColor *doneBg = [UIColor colorWithRed:0.05 green:0.35 blue:0.26 alpha:1.0];
    for (int i = 0; i < 3; i++) {
        NSString *txt = [NSString stringWithFormat:@"%@  %@", _taskDone[i] ? @"[x]" : @"[ ]", labels[i]];
        [_taskBtns[i] setTitle:txt forState:UIControlStateNormal];
        _taskBtns[i].backgroundColor = _taskDone[i] ? doneBg : idleSlate;
    }
}

- (void)stopTimer {
    if (_timer) {
        [_timer invalidate];
        _timer = nil;
    }
    _running = NO;
}

- (void)pick25 { [self stopTimer]; _presetSeconds = 25 * 60; _remainingSeconds = _presetSeconds; [self refreshUi]; }
- (void)pick15 { [self stopTimer]; _presetSeconds = 15 * 60; _remainingSeconds = _presetSeconds; [self refreshUi]; }
- (void)pick5  { [self stopTimer]; _presetSeconds = 5 * 60;  _remainingSeconds = _presetSeconds; [self refreshUi]; }

- (void)toggleStart {
    if (_running) {
        [self stopTimer];
    } else {
        if (_remainingSeconds <= 0) _remainingSeconds = _presetSeconds;
        _running = YES;
        _timer = [NSTimer scheduledTimerWithTimeInterval:1.0
                                                  target:self
                                                selector:@selector(onTick:)
                                                userInfo:nil
                                                 repeats:YES];
    }
    [self refreshUi];
}

- (void)onTick:(NSTimer *)t {
    (void)t;
    if (_remainingSeconds > 0) {
        _remainingSeconds -= 1;
    }
    if (_remainingSeconds == 0) {
        [self stopTimer];
        [self completeSession];
        return;
    }
    [self refreshUi];
}

- (void)resetTimer {
    [self stopTimer];
    _remainingSeconds = _presetSeconds;
    [self refreshUi];
}

- (void)addMinute {
    _remainingSeconds += 60;
    [self refreshUi];
}

- (void)completeSession {
    _completedSessions += 1;
    [[NSUserDefaults standardUserDefaults] setInteger:_completedSessions forKey:kCompletedKey];
    [self refreshUi];
}

- (void)toggleTask0 { _taskDone[0] = !_taskDone[0]; [self refreshUi]; }
- (void)toggleTask1 { _taskDone[1] = !_taskDone[1]; [self refreshUi]; }
- (void)toggleTask2 { _taskDone[2] = !_taskDone[2]; [self refreshUi]; }

@end

@interface FocusPulseDelegate : UIResponder <UIApplicationDelegate>
@property(nonatomic, strong) UIWindow *window;
@end

@implementation FocusPulseDelegate
- (BOOL)application:(UIApplication *)application
    didFinishLaunchingWithOptions:(NSDictionary<UIApplicationLaunchOptionsKey, id> *)options {
    (void)application;
    (void)options;
    self.window = [[UIWindow alloc] initWithFrame:[UIScreen mainScreen].bounds];
    self.window.rootViewController = [[FocusPulseViewController alloc] init];
    [self.window makeKeyAndVisible];
    printf("FocusPulse launched\n");
    return YES;
}
@end

int main(int argc, char *argv[]) {
    @autoreleasepool {
        return UIApplicationMain(argc, argv, nil, NSStringFromClass([FocusPulseDelegate class]));
    }
}
