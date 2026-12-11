from django.db import migrations


def normalize_routes(apps, schema_editor):
    Car = apps.get_model('backend', 'Car')
    for car in Car.objects.all():
        if car.route and '->' in car.route:
            car.route = car.route.replace('->', '→').strip()
            car.save()


class Migration(migrations.Migration):

    dependencies = [
        ('backend', '0005_alter_car_route'),
    ]

    operations = [
        migrations.RunPython(normalize_routes, migrations.RunPython.noop),
    ]
