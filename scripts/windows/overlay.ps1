$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
[xml]$layout = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
    Title="视频笔记" Width="365" Height="500" MinWidth="310" MinHeight="310"
    Left="28" Top="70" Topmost="True" WindowStyle="None" AllowsTransparency="True"
    Background="Transparent" ResizeMode="CanResizeWithGrip" FontFamily="Microsoft YaHei UI" FontSize="14" Foreground="White">
  <Border CornerRadius="12" Padding="14" BorderBrush="#557A98A0" BorderThickness="1">
    <Border.Background><SolidColorBrush Color="#09151B" Opacity=".72"/></Border.Background>
    <DockPanel LastChildFill="True">
      <DockPanel DockPanel.Dock="Top" Margin="0,0,0,8">
        <Button DockPanel.Dock="Right" Name="closePanel" Content="×" Width="30" Height="26" ToolTip="收回悬浮窗，继续记录"/>
        <TextBlock Name="drag" Cursor="SizeAll" Background="#16000000" ToolTip="按住标题或记录区拖动窗口" Padding="6,6" Text="⠿  视频笔记 · 拖动移动" FontWeight="Bold" TextTrimming="CharacterEllipsis">
          <TextBlock.Effect><DropShadowEffect ShadowDepth="1" BlurRadius="4" Color="Black"/></TextBlock.Effect>
        </TextBlock>
      </DockPanel>
      <DockPanel DockPanel.Dock="Top" Margin="0,0,0,8">
        <TextBlock Name="label" Width="112" Text="背景透明 28%" FontWeight="Bold">
          <TextBlock.Effect><DropShadowEffect ShadowDepth="1" BlurRadius="4" Color="Black"/></TextBlock.Effect>
        </TextBlock>
        <Slider Name="alpha" Minimum="0" Maximum="100" Value="28" TickFrequency="1" IsSnapToTickEnabled="True"/>
      </DockPanel>
      <DockPanel DockPanel.Dock="Bottom" Margin="0,10,0,5">
        <Button DockPanel.Dock="Right" Name="stop" Content="结束记录" Width="78" Height="34" Margin="6,0,0,0" IsEnabled="False"/>
        <Button DockPanel.Dock="Left" Name="toggle" Content="开始记录" Background="#33D6D1" Width="90" Margin="0,0,6,0" FontWeight="Bold" IsEnabled="False"/>
        <Button Name="shot" Content="＋ 截图" Background="#C6E86B" FontWeight="Bold" IsEnabled="False"/>
      </DockPanel>
      <StackPanel DockPanel.Dock="Bottom" Margin="0,6,0,0">
        <TextBox Name="memo" MaxLength="1500" Padding="5" Height="54" AcceptsReturn="True" TextWrapping="Wrap" VerticalScrollBarVisibility="Auto" Background="#EE102024" Foreground="White" CaretBrush="White" ToolTip="写下问题或想法，Ctrl + Enter 记下"/>
        <DockPanel Margin="0,6,0,0">
          <Button DockPanel.Dock="Right" Name="addMemo" Width="82" Margin="6,0,0,0" Height="29" IsEnabled="False" Content="记下"/>
          <ComboBox Name="kind" SelectedIndex="0" Foreground="Black" VerticalContentAlignment="Center">
            <ComboBoxItem Tag="question">提问 · AI 解答</ComboBoxItem>
            <ComboBoxItem Tag="idea">想法 · AI 润色</ComboBoxItem>
            <ComboBoxItem Tag="private">仅保存</ComboBoxItem>
          </ComboBox>
        </DockPanel>
      </StackPanel>
      <ScrollViewer Name="scroll" VerticalScrollBarVisibility="Auto" Background="#01000000">
        <TextBlock Name="notes" TextWrapping="Wrap" FontSize="16" LineHeight="25" FontWeight="SemiBold" Padding="3">
          <TextBlock.Effect><DropShadowEffect ShadowDepth="1" BlurRadius="3" Opacity="1" Color="Black"/></TextBlock.Effect>
        </TextBlock>
      </ScrollViewer>
    </DockPanel>
  </Border>
</Window>
'@
$win = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($layout))
$alpha = $win.FindName('alpha')
$notes = $win.FindName('notes')
$scroll = $win.FindName('scroll')
$drag = $win.FindName('drag')
$shot = $win.FindName('shot')
$toggle = $win.FindName('toggle')
$stop = $win.FindName('stop')
$memo = $win.FindName('memo')
$addMemo = $win.FindName('addMemo')
$script:typing = $false
$memo.Add_TextChanged({
    $hasText = $memo.Text.Trim().Length -gt 0
    if ($hasText -and !$script:typing) { [Console]::WriteLine('mark') }
    $script:typing = $hasText
})
$addMemo.Add_Click({
    if (!$memo.Text.Trim()) { return }
    $kind = $win.FindName('kind').SelectedItem.Tag
    $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($memo.Text))
    [Console]::WriteLine("memo:${kind}:$encoded")
    $memo.Clear()
})
$memo.Add_PreviewKeyDown({
    param($sender,$ev)
    if ($ev.Key -eq 'Return' -and [Windows.Input.Keyboard]::Modifiers -eq 'Control' -and $addMemo.IsEnabled) {
        $ev.Handled = $true
        $addMemo.RaiseEvent([Windows.RoutedEventArgs]::new([Windows.Controls.Button]::ClickEvent))
    }
})
$brush = $win.Content.Background.Clone()
$win.Content.Background = $brush
$alpha.Add_ValueChanged({
    $brush.Opacity = 1 - $alpha.Value/100
    $win.FindName('label').Text = "背景透明 $($alpha.Value)%"
})
$win.Add_PreviewMouseLeftButtonDown({
    param($sender, $eventArgs)
    if (!$drag.IsMouseOver -and !$scroll.IsMouseOver) { return }
    if ($scroll.Template.FindName('PART_VerticalScrollBar', $scroll).IsMouseOver) { return }
    if ($alpha.IsMouseOver -or $toggle.IsMouseOver -or $shot.IsMouseOver -or $stop.IsMouseOver -or $win.FindName('closePanel').IsMouseOver) { return }
    if ($eventArgs.LeftButton -eq [Windows.Input.MouseButtonState]::Pressed) {
        $eventArgs.Handled = $true
        try { $win.DragMove() } catch [InvalidOperationException] { return }
    }
})
$toggle.Add_Click({
    if ($toggle.Tag) { [Console]::WriteLine('pause') }
    else { [Console]::WriteLine('resume') }
})
$win.FindName('closePanel').Add_Click({ $win.Close() })
$shot.Add_Click({ [Console]::WriteLine('shot') })
$stop.Add_Click({ [Console]::WriteLine('stop') })
$reader = [IO.StreamReader]::new([Console]::OpenStandardInput())
$script:nextLine = $reader.ReadLineAsync()
$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(100)
$timer.Add_Tick({
    if (!$script:nextLine.IsCompleted) { return }
    $line = $script:nextLine.Result
    if (!$line) { $win.Close(); return }
    $script:nextLine = $reader.ReadLineAsync()
    $data = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    $drag.Text = "⠿  " + $data.status
    $toggle.Content = $data.label
    $toggle.IsEnabled = $data.toggle
    $toggle.Tag = $data.active
    $shot.IsEnabled = $data.shot
    $stop.IsEnabled = $data.stop
    $addMemo.IsEnabled = [bool]$data.memo
    if ($notes.Text -ne $data.lines) {
        $follow = $scroll.ScrollableHeight - $scroll.VerticalOffset -lt 25
        $notes.Text = $data.lines
        if ($follow) { $scroll.ScrollToEnd() }
    }
})
$win.Add_ContentRendered({ [Console]::WriteLine('ready') })
$timer.Start()
$null = $win.ShowDialog()
$timer.Stop()
