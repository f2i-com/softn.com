extends MeshInstance3D

func _on_pulse(amount: float, offset: Vector3) -> void:
    position += offset * amount
