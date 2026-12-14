extends Node3D

signal pulse(amount: float, offset: Vector3)
enum Status { IDLE, ACTIVE, COOLING }
var status: Status = Status.IDLE
@onready var clock: Timer = $Clock

func _ready() -> void:
    $Sensor.body_exited.connect(_on_exit)
    $Indicator.hide()

func _on_enter(body: Node3D) -> void:
    if body.is_in_group("carriers") and body.name == "Ball":
        status = Status.ACTIVE
        $Indicator.show()
        pulse.emit(2.0, Vector3.UP)
        clock.start()

func _on_exit(_body: Node3D) -> void:
    $Indicator.hide()

func _on_timeout():
    status = Status.COOLING
    pulse.emit(3.0, Vector3.UP)

func _input(event: InputEvent):
    if event.is_action_pressed("boost"):
        pulse.emit(1.0 if clock.is_stopped() else 2.0, Vector3.RIGHT)

func _process(delta: float):
    match status:
        Status.IDLE:
            pass
        Status.ACTIVE:
            $Indicator.rotate_y(delta)
        _:
            $Indicator.rotate_x(delta * 2.0)
