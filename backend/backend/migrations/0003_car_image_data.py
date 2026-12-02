# Generated manually for Car.image_data field

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('backend', '0002_auto_20261112_1233'),
    ]

    operations = [
        migrations.AddField(
            model_name='car',
            name='image_data',
            field=models.TextField(blank=True, null=True),
        ),
    ]
